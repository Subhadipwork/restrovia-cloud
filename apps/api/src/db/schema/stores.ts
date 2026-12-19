import { sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  bigint,
  bigserial,
  boolean,
  char,
  check,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  time,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  BACKUP_DESTINATIONS,
  BACKUP_STATUSES,
  DEFAULT_POS_FEATURES,
  DEFAULT_STORE_TIMEZONE,
  POS_BACKUP_FILE_STATUSES,
  POS_BACKUP_KINDS,
  POS_BACKUP_PAYLOAD_VERSIONS,
  STORE_ACTIVATIONS,
  STORE_STATUSES,
} from '@restrovia/shared';
import { admins } from './admin.js';
import { bytea, citext, createdAt, moneyZero, oneOf, tstz, updatedAt } from './columns.js';

/** One business whose outlets share a customer book. A store gets its own on first customer sync. */
export const brands = pgTable('brands', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().default(''),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const stores = pgTable(
  'stores',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id').references(() => brands.id),
    name: text('name').notNull().default(''),
    contactName: text('contact_name'),
    email: citext('email'),
    phone: text('phone'),
    country: char('country', { length: 2 }),
    currency: char('currency', { length: 3 }),
    timezone: text('timezone').notNull().default(DEFAULT_STORE_TIMEZONE),
    businessDayStart: time('business_day_start').notNull().default('00:00'),
    address: text('address'),
    storeType: text('store_type').notNull().default('cafe'),
    status: text('status').notNull().default('active'),
    activation: text('activation').notNull().default('active'),
    /** For a pending store: the store that had this computer before, shown to admins as a hint. */
    suggestedStoreId: uuid('suggested_store_id').references((): AnyPgColumn => stores.id, {
      onDelete: 'set null',
    }),
    /** For a store an admin merged into another (status `deleted`): the store it went into. */
    mergedIntoStoreId: uuid('merged_into_store_id').references((): AnyPgColumn => stores.id, {
      onDelete: 'set null',
    }),
    emailProductUpdates: boolean('email_product_updates').notNull().default(false),
    emailMarketing: boolean('email_marketing').notNull().default(false),
    /** When add-ons the POS already had switched on were recorded as kept; set once per store. */
    addonsGrandfatheredAt: tstz('addons_grandfathered_at'),
    /** Goes up on every lock change, so a POS refuses a licence from before the latest lock. */
    policyRev: integer('policy_rev').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: tstz('deleted_at'),
  },
  (t) => [
    check('stores_status_check', oneOf(t.status, STORE_STATUSES)),
    check('stores_activation_check', oneOf(t.activation, STORE_ACTIVATIONS)),
    index('stores_pending_idx')
      .on(t.createdAt)
      .where(sql`${t.activation} = 'pending'`),
    index('stores_status_idx').on(t.status),
    index('stores_name_lower_idx').on(sql`lower(${t.name})`),
    index('stores_brand_idx').on(t.brandId),
  ],
);

/** Whether a store's contact address was confirmed, and the one link still waiting to be used. */
export const storeEmailVerifications = pgTable('store_email_verifications', {
  storeId: uuid('store_id')
    .primaryKey()
    .references(() => stores.id, { onDelete: 'cascade' }),
  /** The address `verifiedAt` vouches for; a changed store email reads unverified again. */
  verifiedAddress: citext('verified_address'),
  verifiedAt: tstz('verified_at'),
  sentAt: tstz('sent_at'),
  /** Sending again replaces the earlier link. */
  tokenHash: bytea('token_hash'),
  tokenAddress: citext('token_address'),
  tokenExpiresAt: tstz('token_expires_at'),
});

export const posDevices = pgTable(
  'pos_devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    posHash: text('pos_hash').notNull(),
    apiKeyLookup: bytea('api_key_lookup').notNull(),
    apiKeyEnc: bytea('api_key_enc').notNull(),
    deviceSecretHash: text('device_secret_hash').notNull(),
    deviceName: text('device_name'),
    platform: text('platform'),
    arch: text('arch'),
    appVersion: text('app_version'),
    runMode: text('run_mode'),
    installSource: text('install_source'),
    lastHeartbeatAt: tstz('last_heartbeat_at'),
    lastIp: inet('last_ip'),
    activeOrders: integer('active_orders').notNull().default(0),
    todayBills: integer('today_bills').notNull().default(0),
    todaySales: moneyZero('today_sales'),
    features: jsonb('features')
      .$type<Record<string, boolean>>()
      .notNull()
      .default({ ...DEFAULT_POS_FEATURES }),
    diagnosticsConsent: boolean('diagnostics_consent').notNull().default(false),
    /** Hash of the computer's hardware ID, set at the first licence check-in. Null until then. */
    machineIdHash: text('machine_id_hash'),
    lastLicenceAt: tstz('last_licence_at'),
    revokedAt: tstz('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('pos_devices_pos_hash_key').on(t.posHash),
    uniqueIndex('pos_devices_api_key_lookup_key').on(t.apiKeyLookup),
    index('pos_devices_store_idx').on(t.storeId),
    index('pos_devices_heartbeat_idx').on(t.lastHeartbeatAt),
  ],
);

/**
 * Every computer that has started a trial, by its hardware hash. Kept when the store or device is
 * deleted, so deleting data and reinstalling never starts a second trial on one computer.
 */
export const machineTrials = pgTable('machine_trials', {
  machineIdHash: text('machine_id_hash').primaryKey(),
  storeId: uuid('store_id').references(() => stores.id, { onDelete: 'set null' }),
  firstSeenAt: tstz('first_seen_at').notNull().defaultNow(),
});

/**
 * Each time an admin blocked the store's cloud access (stores.status `suspended`), with the reason
 * its owners and POS are shown. The open block has no `lifted_at`.
 */
export const storeBlocks = pgTable(
  'store_blocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    blockedAt: tstz('blocked_at').notNull().defaultNow(),
    blockedByAdmin: uuid('blocked_by_admin').references(() => admins.id, { onDelete: 'set null' }),
    liftedAt: tstz('lifted_at'),
    liftedByAdmin: uuid('lifted_by_admin').references(() => admins.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('store_blocks_one_open_key')
      .on(t.storeId)
      .where(sql`${t.liftedAt} is null`),
    index('store_blocks_store_idx').on(t.storeId, t.blockedAt),
  ],
);

/** One unbroken online period of a device: heartbeats or licence check-ins without a long gap. */
export const posPresence = pgTable(
  'pos_presence',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => posDevices.id, { onDelete: 'cascade' }),
    startedAt: tstz('started_at').notNull(),
    lastSeenAt: tstz('last_seen_at').notNull(),
  },
  (t) => [
    index('pos_presence_device_seen_idx').on(t.deviceId, t.lastSeenAt),
    index('pos_presence_store_seen_idx').on(t.storeId, t.lastSeenAt),
  ],
);

/** Backups the POS reports making, locally or to Google Drive. */
export const posBackups = pgTable(
  'pos_backups',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => posDevices.id, { onDelete: 'cascade' }),
    eventId: text('event_id').notNull(),
    destination: text('destination').notNull(),
    status: text('status').notNull(),
    fileName: text('file_name'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    error: text('error'),
    occurredAt: tstz('occurred_at').notNull(),
    receivedAt: tstz('received_at').notNull().defaultNow(),
  },
  (t) => [
    check('pos_backups_destination_check', oneOf(t.destination, BACKUP_DESTINATIONS)),
    check('pos_backups_status_check', oneOf(t.status, BACKUP_STATUSES)),
    uniqueIndex('pos_backups_device_event_key').on(t.deviceId, t.eventId),
    index('pos_backups_store_occurred_idx').on(t.storeId, t.occurredAt),
  ],
);

/**
 * Database backup files a POS uploads to Restrovia Cloud. The columns carry the same metadata the
 * POS writes as `appProperties` on its Google Drive backups; the file lives under
 * BACKUP_STORAGE_DIR at `storage_path`.
 */
export const posBackupFiles = pgTable(
  'pos_backup_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => posDevices.id, { onDelete: 'cascade' }),
    installationId: text('installation_id').notNull(),
    runId: uuid('run_id').notNull(),
    kind: text('kind').notNull(),
    payloadVersion: text('payload_version').notNull(),
    status: text('status').notNull().default('uploading'),
    fileName: text('file_name').notNull(),
    byteCount: bigint('byte_count', { mode: 'number' }).notNull(),
    sha256: text('sha256').notNull(),
    schemaVersion: integer('schema_version').notNull(),
    appVersion: text('app_version').notNull(),
    backupCreatedAt: tstz('backup_created_at').notNull(),
    partsReceived: integer('parts_received').notNull().default(0),
    /** Relative to BACKUP_STORAGE_DIR, so the folder can move without rewriting rows. */
    storagePath: text('storage_path').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    completedAt: tstz('completed_at'),
  },
  (t) => [
    check('pos_backup_files_kind_check', oneOf(t.kind, POS_BACKUP_KINDS)),
    check('pos_backup_files_status_check', oneOf(t.status, POS_BACKUP_FILE_STATUSES)),
    check('pos_backup_files_payload_check', oneOf(t.payloadVersion, POS_BACKUP_PAYLOAD_VERSIONS)),
    check('pos_backup_files_byte_count_check', sql`${t.byteCount} > 0`),
    check('pos_backup_files_sha256_check', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    uniqueIndex('pos_backup_files_device_run_key').on(t.deviceId, t.runId),
    index('pos_backup_files_store_created_idx').on(t.storeId, t.status, t.backupCreatedAt),
    index('pos_backup_files_status_updated_idx').on(t.status, t.updatedAt),
  ],
);

export const requestNonces = pgTable(
  'request_nonces',
  {
    deviceId: uuid('device_id')
      .notNull()
      .references(() => posDevices.id, { onDelete: 'cascade' }),
    nonce: uuid('nonce').notNull(),
    seenAt: tstz('seen_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.deviceId, t.nonce] }),
    index('request_nonces_seen_idx').on(t.seenAt),
  ],
);
