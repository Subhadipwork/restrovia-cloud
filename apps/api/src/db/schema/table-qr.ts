import { jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import type { PosTableQrSnapshot } from '@restrovia/shared';
import { bytea, createdAt, tstz } from './columns.js';
import { posDevices, stores } from './stores.js';

type Code = Omit<PosTableQrSnapshot['codes'][number], 'link'> & { has_link: boolean };

/**
 * The newest Table QR state a store's POS sent: its tables, QR codes and card design, so the owner
 * portal can show and print them without asking the POS. The links guests open are kept encrypted.
 */
export const tableQrSnapshots = pgTable('table_qr_snapshots', {
  storeId: uuid('store_id')
    .primaryKey()
    .references(() => stores.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').references(() => posDevices.id, { onDelete: 'set null' }),
  hash: text('hash').notNull(),
  storeName: text('store_name').notNull().default(''),
  gateway: jsonb('gateway').$type<PosTableQrSnapshot['gateway']>().notNull(),
  tables: jsonb('tables').$type<PosTableQrSnapshot['tables']>().notNull(),
  codes: jsonb('codes').$type<Code[]>().notNull(),
  /** JSON object of code ID → link, encrypted with the API's column key. */
  linksEnc: bytea('links_enc').notNull(),
  design: jsonb('design').$type<Record<string, unknown>>().notNull(),
  /** The table page guests see first; null until the POS sends one. */
  page: jsonb('page').$type<Record<string, unknown>>(),
  /** The ordering page settings and Table QR rules; null until the POS sends them. */
  ordering: jsonb('ordering').$type<NonNullable<PosTableQrSnapshot['ordering']>>(),
  rules: jsonb('rules').$type<NonNullable<PosTableQrSnapshot['rules']>>(),
  /** The loyalty card programme and counts; null until the POS sends them. */
  loyalty: jsonb('loyalty').$type<NonNullable<PosTableQrSnapshot['loyalty']>>(),
  /** Location check: the café's pin and distance; null until the POS sends them. */
  location: jsonb('location').$type<NonNullable<PosTableQrSnapshot['location']>>(),
  /** When the POS built this snapshot; an older snapshot never replaces a newer one. */
  posGeneratedAt: tstz('pos_generated_at').notNull(),
  syncedAt: tstz('synced_at').notNull().defaultNow(),
  createdAt: createdAt(),
});

/**
 * The ordering-gateway address Restrovia enrolled each store at. Kept so that enrolling again (a
 * reinstall or a restored backup) keeps the same address, and the printed QR codes keep working.
 * The credential is given to the POS once and never stored here.
 */
export const gatewayEnrollments = pgTable('gateway_enrollments', {
  storeId: uuid('store_id')
    .primaryKey()
    .references(() => stores.id, { onDelete: 'cascade' }),
  gatewayStoreId: text('gateway_store_id').notNull(),
  domain: text('domain').notNull(),
  enrolledAt: tstz('enrolled_at').notNull().defaultNow(),
  createdAt: createdAt(),
});
