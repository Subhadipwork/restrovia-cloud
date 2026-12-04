import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DB, type Database } from '../db/database.module.js';
import {
  brands,
  customerProfiles,
  customerSyncSources,
  storeCustomers,
  stores,
} from '../db/schema/index.js';
import { LicensingService } from '../pos/licensing.service.js';
import type { PosDevice } from '../pos/pos-auth.guard.js';
import { type FullRecord, isRemoved, phoneE164, type SyncBatch } from './customer-record.js';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type StoreCustomer = typeof storeCustomers.$inferSelect;

export type SyncResult = { accepted: number; removed: number; skipped: number };

/**
 * Receives the POS customer list. `store_customers` keeps one row per POS customer and is never
 * deleted; customers with the same phone in one brand share a `customer_profiles` row, which is
 * recalculated from its store customers after every batch.
 */
@Injectable()
export class PosCustomersService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly licensing: LicensingService,
  ) {}

  async sync(device: PosDevice, batch: SyncBatch): Promise<SyncResult> {
    const state = await this.licensing.stateFor(device.storeId);
    if (!state.features.includes('customer_sync')) {
      throw new ForbiddenException({ error: 'addon_required', addon: 'customer_sync' });
    }
    const storeId = device.storeId;

    return this.db.transaction(async (tx) => {
      // One batch at a time per POS database, so two retries can't interleave their writes.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`customer-sync:${storeId}:${batch.db_id}`}))`,
      );
      const brandId = await this.ensureBrand(tx, storeId);
      await tx
        .insert(customerSyncSources)
        .values({
          storeId,
          sourceDbId: batch.db_id,
          deviceId: device.id,
          currentEpoch: batch.epoch,
        })
        .onConflictDoUpdate({
          target: [customerSyncSources.storeId, customerSyncSources.sourceDbId],
          set: { deviceId: device.id, currentEpoch: batch.epoch, lastBatchAt: sql`now()` },
        });

      const existing = new Map(
        (
          await tx
            .select()
            .from(storeCustomers)
            .where(
              and(
                eq(storeCustomers.storeId, storeId),
                eq(storeCustomers.sourceDbId, batch.db_id),
                inArray(
                  storeCustomers.posCustomerId,
                  batch.customers.map((c) => c.id),
                ),
              ),
            )
        ).map((row) => [row.posCustomerId, row]),
      );

      const result: SyncResult = { accepted: 0, removed: 0, skipped: 0 };
      const touched = new Set<string>();
      // Same order in every batch, so concurrent batches lock shared profiles in the same order.
      const ordered = [...batch.customers].sort((a, b) => a.id.localeCompare(b.id));

      for (const record of ordered) {
        const row = existing.get(record.id);
        const stale = row && row.srcEpoch === batch.epoch && record.rev <= row.srcRev;
        if (stale) {
          result.skipped++;
          continue;
        }
        if (isRemoved(record)) {
          if (!row) {
            result.skipped++;
            continue;
          }
          await tx
            .update(storeCustomers)
            .set({
              removedOnPosAt: row.removedOnPosAt ?? sql`now()`,
              srcEpoch: batch.epoch,
              srcRev: record.rev,
              syncedAt: sql`now()`,
            })
            .where(eq(storeCustomers.id, row.id));
          result.removed++;
          continue;
        }

        const values = this.rowValues(record, row);
        const profileId = row?.profileLocked
          ? row.profileId
          : await this.resolveProfile(tx, brandId, values.phoneE164, row);
        if (row) {
          await tx
            .update(storeCustomers)
            .set({ ...values, profileId, srcEpoch: batch.epoch, srcRev: record.rev })
            .where(eq(storeCustomers.id, row.id));
          touched.add(row.profileId);
        } else {
          await tx.insert(storeCustomers).values({
            ...values,
            storeId,
            sourceDbId: batch.db_id,
            posCustomerId: record.id,
            profileId,
            srcEpoch: batch.epoch,
            srcRev: record.rev,
          });
        }
        touched.add(profileId);
        result.accepted++;
      }

      await this.recomputeProfiles(tx, [...touched]);
      return result;
    });
  }

  /** The row's columns from a POS record. An erased customer keeps its personal fields blank. */
  private rowValues(record: FullRecord, row: StoreCustomer | undefined) {
    const erased = Boolean(row?.erasedAt);
    const phone = erased ? null : record.phone?.trim() || null;
    return {
      name: erased ? '' : record.name.trim(),
      phone,
      phoneE164: phoneE164(phone),
      countryCode: record.country_code,
      email: erased ? null : record.email?.trim() || null,
      isActive: record.is_active,
      removedOnPosAt: null,
      visitCount: record.visit_count,
      totalSpend: record.total_spend.toFixed(2),
      firstVisitAt: record.first_visit_at,
      lastVisitAt: record.last_visit_at,
      loyaltyPoints: record.loyalty_points.toFixed(2),
      tags: record.tags,
      topItems: record.top_items,
      posCreatedAt: record.created_at,
      posUpdatedAt: record.updated_at,
      syncedAt: sql`now()`,
    };
  }

  /** The store's brand, creating one named after the store the first time. */
  private async ensureBrand(tx: Tx, storeId: string): Promise<string> {
    const [store] = await tx
      .select({ brandId: stores.brandId, name: stores.name })
      .from(stores)
      .where(eq(stores.id, storeId))
      .for('update');
    if (store.brandId) return store.brandId;
    const [brand] = await tx
      .insert(brands)
      .values({ name: store.name })
      .returning({ id: brands.id });
    await tx.update(stores).set({ brandId: brand.id }).where(eq(stores.id, storeId));
    return brand.id;
  }

  /**
   * The brand's profile for this phone. Without a phone the customer keeps a profile of its own:
   * its current one if that has no phone, else a new one.
   */
  private async resolveProfile(
    tx: Tx,
    brandId: string,
    phone: string | null,
    row: StoreCustomer | undefined,
  ): Promise<string> {
    if (phone) {
      const [profile] = await tx
        .insert(customerProfiles)
        .values({ brandId, phoneE164: phone })
        .onConflictDoUpdate({
          target: [customerProfiles.brandId, customerProfiles.phoneE164],
          targetWhere: sql`${customerProfiles.phoneE164} is not null`,
          set: { updatedAt: sql`now()` },
        })
        .returning({ id: customerProfiles.id });
      return profile.id;
    }
    if (row) {
      const [current] = await tx
        .select({ phone: customerProfiles.phoneE164, brandId: customerProfiles.brandId })
        .from(customerProfiles)
        .where(eq(customerProfiles.id, row.profileId));
      if (current && current.phone === null && current.brandId === brandId) return row.profileId;
    }
    const [profile] = await tx
      .insert(customerProfiles)
      .values({ brandId, phoneE164: null })
      .returning({ id: customerProfiles.id });
    return profile.id;
  }

  /** Rebuilds the totals of these profiles from their store customers. */
  async recomputeProfiles(tx: Tx | Database, profileIds: string[]): Promise<void> {
    if (profileIds.length === 0) return;
    const ids = sql.join(
      [...new Set(profileIds)].sort().map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    await tx.execute(sql`
      update customer_profiles p set
        display_name = coalesce(a.display_name, ''),
        outlets_count = a.outlets,
        visit_count = a.visits,
        currency = a.currency,
        total_spend = a.spend,
        first_visit_at = a.first_visit,
        last_visit_at = a.last_visit,
        updated_at = now()
      from (
        select p2.id, x.*
        from customer_profiles p2
        left join lateral (
          select
            (array_agg(sc.name order by sc.last_visit_at desc nulls last,
                                       sc.pos_updated_at desc nulls last)
              filter (where sc.name <> '' and sc.erased_at is null))[1] as display_name,
            count(distinct sc.store_id)::int as outlets,
            coalesce(sum(sc.visit_count), 0)::int as visits,
            case when count(distinct st.currency) <= 1 then max(st.currency) end as currency,
            case when count(distinct st.currency) <= 1
              then coalesce(sum(sc.total_spend), 0) end as spend,
            min(sc.first_visit_at) as first_visit,
            max(sc.last_visit_at) as last_visit
          from store_customers sc
          join stores st on st.id = sc.store_id
          where sc.profile_id = p2.id
        ) x on true
        where p2.id in (${ids})
      ) a
      where p.id = a.id
    `);
  }
}
