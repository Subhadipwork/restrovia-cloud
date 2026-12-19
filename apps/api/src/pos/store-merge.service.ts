import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { CURRENT_STORE_ADDON_STATUSES } from '@restrovia/shared';
import {
  customersToMove,
  moveStoreCustomers,
  recountStoreCustomers,
} from '../customers/profiles.js';
import {
  addons,
  owners,
  posDevices,
  storeAddons,
  storeMembers,
  stores,
} from '../db/schema/index.js';
import type { Tx } from '../owner/owner-sessions.js';
import { DeviceMoveService } from './device-move.service.js';
import { deviceLastSeen, isOnline } from './device-status.js';

/**
 * Whether the store rows aliased `a` and `b` look like one café: the same email, the same phone,
 * the same name and address (the rule `shareEarlierTrial` uses), or the same name and an owner in
 * common. The aliases are fixed strings, never user input.
 */
export function sameCafe(a: string, b: string): SQL {
  const [x, y] = [sql.raw(a), sql.raw(b)];
  const digits = (t: SQL) =>
    sql`right(regexp_replace(coalesce(${t}.phone, ''), '[^0-9]', '', 'g'), 10)`;
  return sql`(
    (coalesce(${x}.email, '') <> '' and ${y}.email = ${x}.email)
    or (length(${digits(x)}) >= 7 and ${digits(y)} = ${digits(x)})
    or (btrim(${x}.name) <> '' and btrim(coalesce(${x}.address, '')) <> ''
      and lower(btrim(${y}.name)) = lower(btrim(${x}.name))
      and lower(btrim(coalesce(${y}.address, ''))) = lower(btrim(${x}.address)))
    or (btrim(${x}.name) <> '' and lower(btrim(${y}.name)) = lower(btrim(${x}.name))
      and exists (select 1 from store_members ma
        join store_members mb on mb.owner_id = ma.owner_id
        where ma.store_id = ${x}.id and mb.store_id = ${y}.id))
  )`;
}

/** True for a live store (the row aliased `s`) that looks like another live store. */
export function hasPossibleDuplicate(s: string): SQL {
  const x = sql.raw(s);
  return sql`(${x}.status <> 'deleted' and exists (
    select 1 from stores dup
    where dup.id <> ${x}.id and dup.status <> 'deleted' and ${sameCafe(s, 'dup')}))`;
}

type Device = {
  id: string;
  storeId: string;
  deviceName: string | null;
  platform: string | null;
  machineIdHash: string | null;
  revokedAt: Date | null;
  lastSeen: Date | null;
};

type MergePlan = {
  source: typeof stores.$inferSelect;
  target: typeof stores.$inferSelect;
  /** Each working POS of the source, with the target's POS it replaces to stay within the plan. */
  moves: { device: Device; replaces: Device | null }[];
  /** Switched-off POS of the source: their records move too, so the café's history is whole. */
  retired: Device[];
};

const deviceView = (d: Device) => ({
  id: d.id,
  device_name: d.deviceName,
  platform: d.platform,
  last_seen_at: d.lastSeen,
});

/**
 * Merges one café registered as two stores (a reinstall, a second computer): the source's
 * computers, cloud records, customers and members move to the store kept, and the source is marked
 * deleted with `merged_into_store_id`. Nothing is deleted. The caller audits and runs the
 * transaction; admin Restore undoes the deletion, though moved computers stay where they are.
 */
@Injectable()
export class StoreMergeService {
  constructor(private readonly deviceMove: DeviceMoveService) {}

  /** What merging the source into the target would move and leave behind; changes nothing. */
  async preview(tx: Tx, sourceId: string, targetId: string) {
    return this.describe(tx, await this.plan(tx, sourceId, targetId));
  }

  /** Merges; answers the preview's summary, and the details for the caller's audit entry. */
  async merge(tx: Tx, sourceId: string, targetId: string) {
    await tx
      .select({ id: stores.id })
      .from(stores)
      .where(inArray(stores.id, [sourceId, targetId]))
      .orderBy(asc(stores.id))
      .for('update');
    const plan = await this.plan(tx, sourceId, targetId);
    const summary = await this.describe(tx, plan);

    for (const { device, replaces } of plan.moves) {
      await this.deviceMove.moveWithin(tx, {
        deviceId: device.id,
        targetStoreId: targetId,
        retireDeviceId: replaces?.id ?? null,
      });
    }
    for (const device of plan.retired) {
      await this.deviceMove.moveRetired(tx, device.id, targetId);
    }
    const customers = await moveStoreCustomers(tx, sourceId, targetId);
    const members = await this.addMembers(tx, sourceId, targetId);

    const now = new Date();
    await tx
      .update(stores)
      .set({ status: 'deleted', deletedAt: now, mergedIntoStoreId: targetId, updatedAt: now })
      .where(eq(stores.id, sourceId));
    await recountStoreCustomers(tx, sourceId);
    return {
      summary: { ...summary, customers: { moved: customers.moved, left: customers.stayed } },
      details: {
        store_id: targetId,
        devices_moved: plan.moves.map((m) => m.device.id),
        devices_switched_off: plan.moves.flatMap((m) => (m.replaces ? [m.replaces.id] : [])),
        retired_devices_moved: plan.retired.map((d) => d.id),
        orders_moved: summary.orders,
        backups_moved: summary.backups,
        customers_moved: customers.moved,
        customers_left: customers.stayed,
        members_added: members,
      },
    };
  }

  private async plan(tx: Tx, sourceId: string, targetId: string): Promise<MergePlan> {
    if (sourceId === targetId) throw new BadRequestException({ error: 'same_store' });
    const found = await tx
      .select()
      .from(stores)
      .where(inArray(stores.id, [sourceId, targetId]));
    const source = found.find((s) => s.id === sourceId);
    const target = found.find((s) => s.id === targetId);
    if (!source) throw new NotFoundException({ error: 'store_not_found' });
    if (source.status === 'deleted') throw new ConflictException({ error: 'store_deleted' });
    if (!target || target.status === 'deleted') {
      throw new NotFoundException({ error: 'target_store_not_found' });
    }

    const devices: Device[] = await tx
      .select({
        id: posDevices.id,
        storeId: posDevices.storeId,
        deviceName: posDevices.deviceName,
        platform: posDevices.platform,
        machineIdHash: posDevices.machineIdHash,
        revokedAt: posDevices.revokedAt,
        lastSeen: deviceLastSeen,
      })
      .from(posDevices)
      .where(inArray(posDevices.storeId, [sourceId, targetId]))
      .orderBy(sql`${deviceLastSeen} desc nulls last`, asc(posDevices.createdAt));
    const inTarget = devices.filter((d) => d.storeId === targetId && !d.revokedAt);
    const allowed = await this.deviceMove.allowedDevices(tx, targetId);
    let room = allowed - inTarget.length;
    const working = devices.filter((d) => d.storeId === sourceId && !d.revokedAt);
    // Over its plan already (say, after a downgrade): switching one POS off would not make room.
    if (room < 0 && working.length > 0) {
      throw new ConflictException({ error: 'target_over_limit', max_devices: allowed });
    }
    const moves: MergePlan['moves'] = [];
    for (const device of working) {
      // The target's POS on the same computer, else, when the plan is full, its longest-offline one.
      let replaces =
        (device.machineIdHash && inTarget.find((d) => d.machineIdHash === device.machineIdHash)) ||
        null;
      if (!replaces && room <= 0) {
        replaces = inTarget.findLast((d) => !isOnline(d.lastSeen)) ?? null;
        if (!replaces) throw new ConflictException({ error: 'device_limit', max_devices: allowed });
      }
      if (replaces) inTarget.splice(inTarget.indexOf(replaces), 1);
      else room--;
      moves.push({ device, replaces });
    }
    const retired = devices.filter((d) => d.storeId === sourceId && d.revokedAt);
    return { source, target, moves, retired };
  }

  private async describe(tx: Tx, plan: MergePlan) {
    const { source, target } = plan;
    // One at a time: a transaction's queries share one connection.
    const {
      rows: [counts],
    } = await tx.execute<{
      orders: number;
      backups: number;
      menu_items: number | null;
      table_qr: boolean;
      licence: string | null;
    }>(sql`
      select (select count(*)::int from orders where store_id = ${source.id}) as orders,
        (select count(*)::int from pos_backup_files
          where store_id = ${source.id} and status = 'ready') as backups,
        (select item_count from menu_snapshots where store_id = ${source.id}) as menu_items,
        exists (select 1 from table_qr_snapshots where store_id = ${source.id}) as table_qr,
        (select status from subscriptions where store_id = ${source.id}
          order by created_at desc limit 1) as licence`);
    const customers = await customersToMove(tx, source.id, target.id);
    const members = await this.membersToAdd(tx, source.id, target.id);
    const storeAddonRows = await tx
      .select({ name: addons.name })
      .from(storeAddons)
      .innerJoin(addons, eq(addons.id, storeAddons.addonId))
      .where(
        and(
          eq(storeAddons.storeId, source.id),
          inArray(storeAddons.status, [...CURRENT_STORE_ADDON_STATUSES]),
        ),
      )
      .orderBy(asc(addons.name));
    return {
      source: { id: source.id, name: source.name },
      target: { id: target.id, name: target.name },
      devices: plan.moves.map((m) => ({
        ...deviceView(m.device),
        replaces: m.replaces ? deviceView(m.replaces) : null,
      })),
      retired_devices: plan.retired.length,
      orders: counts.orders,
      backups: counts.backups,
      customers: { moving: customers.moving, already_there: customers.staying },
      members: members.map((m) => ({ email: m.email, role: m.role })),
      stays: {
        menu_items: counts.menu_items,
        table_qr: counts.table_qr,
        addons: storeAddonRows.map((a) => a.name),
        licence: counts.licence,
      },
    };
  }

  /** The source's owners and managers who are not members of the target yet. */
  private async membersToAdd(tx: Tx, sourceId: string, targetId: string) {
    return tx
      .select({
        ownerId: storeMembers.ownerId,
        email: owners.email,
        role: storeMembers.role,
        isPrimary: storeMembers.isPrimary,
      })
      .from(storeMembers)
      .innerJoin(owners, eq(owners.id, storeMembers.ownerId))
      .where(
        and(
          eq(storeMembers.storeId, sourceId),
          sql`not exists (select 1 from store_members t
            where t.store_id = ${targetId} and t.owner_id = ${storeMembers.ownerId})`,
        ),
      )
      .orderBy(desc(storeMembers.isPrimary), asc(owners.email));
  }

  /** Adds them with their role; the target keeps its primary owner, if it has one. */
  private async addMembers(tx: Tx, sourceId: string, targetId: string): Promise<string[]> {
    const adding = await this.membersToAdd(tx, sourceId, targetId);
    const [primary] = await tx
      .select({ ownerId: storeMembers.ownerId })
      .from(storeMembers)
      .where(and(eq(storeMembers.storeId, targetId), eq(storeMembers.isPrimary, true)));
    let needsPrimary = !primary;
    for (const m of adding) {
      const isPrimary = needsPrimary && m.isPrimary;
      if (isPrimary) needsPrimary = false;
      await tx.insert(storeMembers).values({
        storeId: targetId,
        ownerId: m.ownerId,
        role: m.role,
        isPrimary,
      });
    }
    return adding.map((m) => m.ownerId);
  }
}
