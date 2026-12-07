import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DB, type Database } from '../db/database.module.js';
import { customerProfiles, customerSyncSources, storeCustomers } from '../db/schema/index.js';
import {
  ensureBrand,
  newLoneProfile,
  profileForPhone,
  recomputeProfiles,
  type Tx,
} from '../customers/profiles.js';
import { LicensingService } from '../pos/licensing.service.js';
import type { PosDevice } from '../pos/pos-auth.guard.js';
import { type FullRecord, isRemoved, phoneE164, type SyncBatch } from './customer-record.js';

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
      const brandId = await ensureBrand(tx, storeId);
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

      await recomputeProfiles(tx, [...touched]);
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
      loyaltyCard: record.loyalty_card && {
        ...record.loyalty_card,
        joined_at: record.loyalty_card.joined_at?.toISOString() ?? null,
        last_stamp_at: record.loyalty_card.last_stamp_at?.toISOString() ?? null,
      },
      posCreatedAt: record.created_at,
      posUpdatedAt: record.updated_at,
      syncedAt: sql`now()`,
    };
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
    if (phone) return profileForPhone(tx, brandId, phone);
    if (row) {
      const [current] = await tx
        .select({ phone: customerProfiles.phoneE164, brandId: customerProfiles.brandId })
        .from(customerProfiles)
        .where(eq(customerProfiles.id, row.profileId));
      if (current && current.phone === null && current.brandId === brandId) return row.profileId;
    }
    return newLoneProfile(tx, brandId);
  }
}
