import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import {
  TABLE_QR_CHANGE_TTL_SECONDS,
  type StoreMemberRole,
  type TableQrAction,
} from '@restrovia/shared';
import { CommandsService } from '../commands/commands.service.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { DB, type Database } from '../db/database.module.js';
import { commands, posDevices, tableQrSnapshots } from '../db/schema/index.js';
import type { StoreRow } from '../owner-stores/store-member.guard.js';
import { deviceLastSeen, isOnline } from '../pos/device-status.js';
import { LicensingService } from '../pos/licensing.service.js';

const CHANGES_SHOWN = 20;
const CHANGES_DAYS = 7;

type ChangePayload = { change_id?: string; actions?: TableQrAction[] };

/**
 * Table QR in the owner portal: the POS's tables and codes as it last sent them, and the changes an
 * owner sends back as `table_qr.apply`. The POS decides; the portal shows what it reports.
 */
@Injectable()
export class OwnerTableQrService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly commands: CommandsService,
    private readonly licensing: LicensingService,
    private readonly crypto: CryptoService,
  ) {}

  async overview(store: StoreRow, role: StoreMemberRole) {
    const [state, row, online, changes] = await Promise.all([
      this.licensing.stateFor(store.id),
      this.db.query.tableQrSnapshots.findFirst({ where: eq(tableQrSnapshots.storeId, store.id) }),
      this.posOnline(store.id),
      this.recentChanges(store.id),
    ]);
    const waiting = changes.filter((c) => c.status === 'waiting');
    const replacing = new Set(
      waiting.flatMap((c) =>
        c.actions.filter((a) => a.type === 'replace').map((a) => (a as { target: string }).target),
      ),
    );
    const base = {
      addon: state.features.includes('table_qr'),
      role,
      online,
      changes: changes.map(({ actions, ...c }) => ({ ...c, actions: actions.length })),
    };
    if (!row) return { ...base, synced: false as const };

    const links = JSON.parse(this.crypto.decrypt(row.linksEnc).toString('utf8')) as Record<
      string,
      string
    >;
    return {
      ...base,
      synced: true as const,
      synced_at: row.syncedAt.toISOString(),
      pos_generated_at: row.posGeneratedAt.toISOString(),
      store_name: row.storeName,
      gateway: row.gateway,
      design: row.design,
      page: row.page,
      tables: row.tables,
      codes: row.codes.map(({ has_link: _hasLink, ...code }) => ({
        ...code,
        link: links[code.id] ?? null,
        replacing: replacing.has('all') || replacing.has(code.id),
      })),
    };
  }

  async change(store: StoreRow, ownerId: string, role: StoreMemberRole, actions: TableQrAction[]) {
    const state = await this.licensing.stateFor(store.id);
    if (!state.features.includes('table_qr')) {
      throw new ForbiddenException({ error: 'addon_required', addon: 'table_qr' });
    }
    const ownerOnly = actions.some(
      (a) => a.type === 'design' || a.type === 'page' || (a.type === 'replace' && a.target === 'all'),
    );
    if (ownerOnly && role !== 'owner') throw new ForbiddenException({ error: 'owner_only' });

    const row = await this.db.query.tableQrSnapshots.findFirst({
      where: eq(tableQrSnapshots.storeId, store.id),
      columns: { codes: true },
    });
    if (!row) throw new NotFoundException({ error: 'table_qr_not_synced' });
    const known = new Set(row.codes.map((c) => c.id));
    const unknown = actions.find(
      (a) =>
        (a.type === 'enable' && !known.has(a.code_id)) ||
        (a.type === 'replace' && a.target !== 'all' && !known.has(a.target)),
    );
    if (unknown) throw new NotFoundException({ error: 'code_not_found' });

    const changeId = randomUUID();
    await this.commands.create(
      store.id,
      'table_qr.apply',
      { change_id: changeId, actions },
      ownerId,
      TABLE_QR_CHANGE_TTL_SECONDS,
    );
    return { change_id: changeId, status: 'waiting' as const };
  }

  private async posOnline(storeId: string): Promise<boolean> {
    const [device] = await this.db
      .select({ lastSeen: deviceLastSeen })
      .from(posDevices)
      .where(and(eq(posDevices.storeId, storeId), isNull(posDevices.revokedAt)))
      .orderBy(sql`${deviceLastSeen} desc nulls last`)
      .limit(1);
    return !!device && isOnline(device.lastSeen);
  }

  private async recentChanges(storeId: string) {
    const rows = await this.db
      .select()
      .from(commands)
      .where(
        and(
          eq(commands.storeId, storeId),
          eq(commands.type, 'table_qr.apply'),
          gt(commands.createdAt, new Date(Date.now() - CHANGES_DAYS * 86_400_000)),
        ),
      )
      .orderBy(desc(commands.createdAt))
      .limit(CHANGES_SHOWN);
    return rows.map((r) => {
      const payload = (r.payload ?? {}) as ChangePayload;
      const expired = r.status === 'expired' || (r.status !== 'done' && r.status !== 'failed' && r.expiresAt < new Date());
      return {
        change_id: payload.change_id ?? r.id,
        actions: payload.actions ?? [],
        status: expired
          ? ('expired' as const)
          : r.status === 'done'
            ? ('applied' as const)
            : r.status === 'failed'
              ? ('refused' as const)
              : ('waiting' as const),
        result: r.result ?? null,
        error: r.error ?? null,
        created_at: r.createdAt.toISOString(),
        completed_at: r.completedAt?.toISOString() ?? null,
      };
    });
  }
}
