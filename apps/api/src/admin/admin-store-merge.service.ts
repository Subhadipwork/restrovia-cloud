import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { CommandsService } from '../commands/commands.service.js';
import { recountStoreCustomers } from '../customers/profiles.js';
import { DB, type Database } from '../db/database.module.js';
import { storeBlocks, stores } from '../db/schema/index.js';
import { sameCafe, StoreMergeService } from '../pos/store-merge.service.js';
import type { AdminRow } from './admin-auth.service.js';
import { writeAudit } from './audit.js';

export type ComparedStore = {
  id: string;
  name: string;
  status: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  created_at: string;
  last_seen_at: string | null;
  computers: number;
  orders: number;
  backups: number;
  licence_status: string | null;
  plan_name: string | null;
  owners: string[];
};

const PAID = ['active', 'past_due'];
const time = (d: string | Date) => new Date(d).getTime();

/** The store to keep: one on a paid plan, else on a trial, else the oldest. */
function storeToKeep(rows: ComparedStore[]): string | null {
  const rank = (r: ComparedStore) =>
    PAID.includes(r.licence_status ?? '') ? 0 : r.licence_status === 'trial' ? 1 : 2;
  const live = rows.filter((r) => r.status !== 'deleted');
  live.sort((a, b) => rank(a) - rank(b) || time(a.created_at) - time(b.created_at));
  return live[0]?.id ?? null;
}

/**
 * Finds stores that are one café registered twice (a reinstall, a second computer) and merges
 * them: the source's computers, cloud records, customers and members move to the store kept, and
 * the source is marked deleted with `merged_into_store_id`. Nothing is deleted; Restore undoes the
 * deletion, though moved computers stay where they are.
 */
@Injectable()
export class AdminStoreMergeService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly merges: StoreMergeService,
    private readonly commands: CommandsService,
  ) {}

  /** The store, then the live stores that look like the same café, and which one to keep. */
  async duplicates(storeId: string) {
    const { rows } = await this.db.execute<ComparedStore>(sql`
      select s.id, s.name, s.status, s.phone, s.email::text as email, s.address, s.created_at,
        (select max(greatest(d.last_heartbeat_at, d.last_licence_at)) from pos_devices d
          where d.store_id = s.id) as last_seen_at,
        (select count(*)::int from pos_devices d
          where d.store_id = s.id and d.revoked_at is null) as computers,
        (select count(*)::int from orders o where o.store_id = s.id) as orders,
        (select count(*)::int from pos_backup_files f
          where f.store_id = s.id and f.status = 'ready') as backups,
        cur.status as licence_status, cur.plan_name,
        coalesce((select array_agg(o.email::text order by m.is_primary desc, o.email)
          from store_members m join owners o on o.id = m.owner_id
          where m.store_id = s.id), '{}') as owners
      from stores s
      left join lateral (
        select sub.status, p.name as plan_name from subscriptions sub
        left join plans p on p.id = sub.plan_id
        where sub.store_id = s.id order by sub.created_at desc limit 1
      ) cur on true
      where s.id = ${storeId} or (s.status <> 'deleted' and exists (
        select 1 from stores me
        where me.id = ${storeId} and me.status <> 'deleted' and ${sameCafe('me', 's')}))
      order by s.id = ${storeId} desc, s.created_at
    `);
    if (rows[0]?.id !== storeId) throw new NotFoundException({ error: 'store_not_found' });
    return { stores: rows, keep_id: rows.length > 1 ? storeToKeep(rows) : null };
  }

  /** What merging the source into the target would move and leave behind; changes nothing. */
  async preview(sourceId: string, targetId: string) {
    return this.db.transaction((tx) => this.merges.preview(tx, sourceId, targetId));
  }

  async merge(sourceId: string, targetId: string, admin: AdminRow, ip: string | null) {
    const result = await this.db.transaction(async (tx) => {
      const { summary, details } = await this.merges.merge(tx, sourceId, targetId);
      await writeAudit(tx, {
        adminId: admin.id,
        action: 'store.merged',
        targetType: 'store',
        targetId: sourceId,
        details,
        ip,
      });
      return summary;
    });
    // Best effort: a POS that misses this still learns at its next licence check-in.
    await this.commands.requestLicenceRefresh(targetId, admin.id).catch(() => undefined);
    return result;
  }

  /** Undoes a removal or merge: the store is live again. Computers that moved stay moved. */
  async restore(storeId: string, admin: AdminRow, ip: string | null) {
    return this.db.transaction(async (tx) => {
      const [store] = await tx.select().from(stores).where(eq(stores.id, storeId)).for('update');
      if (!store) throw new NotFoundException({ error: 'store_not_found' });
      if (store.status !== 'deleted') throw new ConflictException({ error: 'store_not_deleted' });
      const [block] = await tx
        .select({ id: storeBlocks.id })
        .from(storeBlocks)
        .where(and(eq(storeBlocks.storeId, storeId), isNull(storeBlocks.liftedAt)));
      const status = block ? 'suspended' : 'active';
      await tx
        .update(stores)
        .set({ status, deletedAt: null, mergedIntoStoreId: null, updatedAt: new Date() })
        .where(eq(stores.id, storeId));
      if (store.mergedIntoStoreId) await recountStoreCustomers(tx, storeId);
      await writeAudit(tx, {
        adminId: admin.id,
        action: 'store.restored',
        targetType: 'store',
        targetId: storeId,
        details: { status, merged_into_store_id: store.mergedIntoStoreId },
        ip,
      });
      return { status };
    });
  }
}
