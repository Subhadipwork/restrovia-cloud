import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, money, moneyZero, tstz, updatedAt } from './columns.js';
import { brands, posDevices, stores } from './stores.js';

/**
 * One person in one brand. Derived from `store_customers` (rebuildable); outlets of a brand that
 * saw the same phone number share a profile, and different brands never do.
 */
export const customerProfiles = pgTable(
  'customer_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => brands.id),
    /** Null for customers without a usable phone; such a profile holds one store customer. */
    phoneE164: text('phone_e164'),
    displayName: text('display_name').notNull().default(''),
    outletsCount: integer('outlets_count').notNull().default(0),
    visitCount: integer('visit_count').notNull().default(0),
    /** Null when the linked outlets use different currencies. */
    currency: char('currency', { length: 3 }),
    totalSpend: money('total_spend'),
    firstVisitAt: tstz('first_visit_at'),
    lastVisitAt: tstz('last_visit_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('customer_profiles_brand_phone_key')
      .on(t.brandId, t.phoneE164)
      .where(sql`${t.phoneE164} is not null`),
    index('customer_profiles_brand_last_visit_idx').on(t.brandId, t.lastVisitAt),
  ],
);

/**
 * A POS customer as one POS database knows it. The source of truth for the cloud's customer book:
 * rows are never deleted (a trigger refuses it); the POS removing one only sets `removedOnPosAt`.
 */
export const storeCustomers = pgTable(
  'store_customers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id),
    /** Random id of the POS database; survives a backup restore, differs on a fresh install. */
    sourceDbId: text('source_db_id').notNull(),
    posCustomerId: text('pos_customer_id').notNull(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => customerProfiles.id),
    /** Set when an owner merged or split this customer; automatic matching then leaves it alone. */
    profileLocked: boolean('profile_locked').notNull().default(false),
    /** Last accepted write: a new epoch (restore, store move) always wins, else a higher rev. */
    srcEpoch: text('src_epoch').notNull(),
    srcRev: bigint('src_rev', { mode: 'number' }).notNull(),
    name: text('name').notNull().default(''),
    phone: text('phone'),
    phoneE164: text('phone_e164'),
    countryCode: text('country_code'),
    email: text('email'),
    isActive: boolean('is_active').notNull().default(true),
    removedOnPosAt: tstz('removed_on_pos_at'),
    erasedAt: tstz('erased_at'),
    source: text('source').notNull().default('pos'),
    visitCount: integer('visit_count').notNull().default(0),
    totalSpend: moneyZero('total_spend'),
    firstVisitAt: tstz('first_visit_at'),
    lastVisitAt: tstz('last_visit_at'),
    loyaltyPoints: moneyZero('loyalty_points'),
    tags: jsonb('tags').$type<Record<string, number>>().notNull().default({}),
    topItems: jsonb('top_items').$type<string[]>().notNull().default([]),
    posCreatedAt: tstz('pos_created_at'),
    posUpdatedAt: tstz('pos_updated_at'),
    syncedAt: tstz('synced_at').notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('store_customers_source_key').on(t.storeId, t.sourceDbId, t.posCustomerId),
    index('store_customers_store_last_visit_idx').on(t.storeId, t.lastVisitAt),
    index('store_customers_store_phone_idx').on(t.storeId, t.phoneE164),
    index('store_customers_profile_idx').on(t.profileId),
    check('store_customers_source_check', sql`${t.source} in ('pos')`),
    check('store_customers_visit_count_check', sql`${t.visitCount} >= 0`),
  ],
);

/** One POS database sending customers to a store. */
export const customerSyncSources = pgTable(
  'customer_sync_sources',
  {
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id),
    sourceDbId: text('source_db_id').notNull(),
    deviceId: uuid('device_id').references(() => posDevices.id, { onDelete: 'set null' }),
    currentEpoch: text('current_epoch').notNull(),
    firstBatchAt: tstz('first_batch_at').notNull().defaultNow(),
    lastBatchAt: tstz('last_batch_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.sourceDbId] })],
);
