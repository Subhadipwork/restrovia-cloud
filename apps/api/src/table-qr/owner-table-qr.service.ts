import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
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
type ChangeResult = { refused?: { action?: unknown; error?: unknown }[] };

const OWNER_ONLY = new Set<TableQrAction['type']>([
  'design',
  'page',
  'ordering',
  'rules',
  'loyalty',
  'location',
]);
const SHOWN_WAITING = new Set<TableQrAction['type']>([
  'connect',
  'table.create',
  'table.update',
  'table.remove',
  'table.restore',
  'floor.rename',
  'loyalty',
]);
const sameName = (a: string, b: string) => a.trim() === b.trim();

/** What the POS refused in a change it made, with the action it refused. */
function refusals(actions: TableQrAction[], result: unknown) {
  const refused = (result as ChangeResult | null)?.refused;
  if (!Array.isArray(refused)) return [];
  return refused.flatMap((r) => {
    const action = typeof r.action === 'number' ? actions[r.action] : undefined;
    return action ? [{ action, error: typeof r.error === 'string' ? r.error : 'Refused' }] : [];
  });
}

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
      loyalty_addon: state.features.includes('loyalty_card'),
      games_addon: state.features.includes('table_games'),
      role,
      online,
      changes: changes.map(({ actions, result, ...c }) => ({
        ...c,
        actions: actions.length,
        refused: refusals(actions, result),
      })),
      /** Table, floor and connect changes the POS has not made yet, so the portal shows them waiting. */
      waiting: waiting.flatMap((c) => c.actions.filter((a) => SHOWN_WAITING.has(a.type))),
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
      ordering: row.ordering,
      rules: row.rules,
      loyalty: row.loyalty,
      location: row.location,
      tables: row.tables.map((t) => ({ ...t, active: t.active ?? true })),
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
      (a) => OWNER_ONLY.has(a.type) || (a.type === 'replace' && a.target === 'all'),
    );
    if (ownerOnly && role !== 'owner') throw new ForbiddenException({ error: 'owner_only' });
    if (actions.some((a) => a.type === 'loyalty') && !state.features.includes('loyalty_card')) {
      throw new ForbiddenException({ error: 'addon_required', addon: 'loyalty_card' });
    }

    const row = await this.db.query.tableQrSnapshots.findFirst({
      where: eq(tableQrSnapshots.storeId, store.id),
      columns: { codes: true, tables: true },
    });
    if (!row) throw new NotFoundException({ error: 'table_qr_not_synced' });
    const known = new Set(row.codes.map((c) => c.id));
    const unknown = actions.find(
      (a) =>
        (a.type === 'enable' && !known.has(a.code_id)) ||
        (a.type === 'replace' && a.target !== 'all' && !known.has(a.target)),
    );
    if (unknown) throw new NotFoundException({ error: 'code_not_found' });
    this.checkTables(row.tables, actions);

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

  /**
   * Catches what the POS would refuse anyway, so the owner hears it at once: a table that isn't on
   * the POS, or a new table named like one that exists. The POS still checks everything.
   */
  private checkTables(
    tables: { id: string; number: string; active?: boolean }[],
    actions: TableQrAction[],
  ) {
    const byId = new Map(tables.map((t) => [t.id, t]));
    const adding: string[] = [];
    for (const a of actions) {
      if (a.type === 'table.update' || a.type === 'table.remove' || a.type === 'table.restore') {
        if (!byId.has(a.table_id)) throw new NotFoundException({ error: 'table_not_found' });
      }
      if (a.type !== 'table.create') continue;
      const taken = tables.find((t) => sameName(t.number, a.number));
      if (taken) {
        throw new ConflictException({
          error: taken.active === false ? 'table_removed' : 'table_exists',
          number: a.number,
        });
      }
      if (adding.some((n) => sameName(n, a.number))) {
        throw new ConflictException({ error: 'table_exists', number: a.number });
      }
      adding.push(a.number);
    }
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
