/**
 * Request bodies the Restrovia POS sends, matching main/services/cloud-sync.ts in restrovia-pos.
 * Schemas accept unknown extra fields so newer POS versions keep working.
 */
import { z } from 'zod';
import { BACKUP_DESTINATIONS, POS_RECOVERY_MODES } from './constants.js';

/** The café's details, sent at registration and, when they change, in the heartbeat. */
export const posBusinessSchema = z.looseObject({
  name: z.string().default(''),
  contact_name: z.string().default(''),
  email: z.string().default(''),
  phone: z.string().default(''),
  country: z.string().nullish(),
  currency: z.string().optional(),
  timezone: z.string().default(''),
  address: z.string().default(''),
  /** `HH:MM`; the POS sends it only in the heartbeat. */
  business_day_start: z.string().optional(),
});
export type PosBusiness = z.infer<typeof posBusinessSchema>;

export const posRegisterSchema = z.looseObject({
  pos_hash: z.string().min(1),
  device_secret_hash: z.string().min(1),
  device_name: z.string().default(''),
  platform: z.string().default(''),
  arch: z.string().default(''),
  app_version: z.string().default(''),
  run_mode: z.string().default(''),
  install_source: z.string().default(''),
  store_type: z.string().default('cafe'),
  business: posBusinessSchema,
  requested_at: z.string(),
});
export type PosRegisterBody = z.infer<typeof posRegisterSchema>;

export const posRegisterResponseSchema = z.object({
  api_key: z.string(),
  pos_id: z.string(),
  store_id: z.string(),
});
export type PosRegisterResponse = z.infer<typeof posRegisterResponseSchema>;

export const posEventSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  entity_type: z.string().min(1),
  entity_id: z.string().min(1),
  payload: z.unknown(),
});
export type PosEvent = z.infer<typeof posEventSchema>;

export const posEventsBodySchema = z.object({
  pos_hash: z.string().min(1),
  events: z.array(posEventSchema).max(50),
  sent_at: z.string(),
});
export type PosEventsBody = z.infer<typeof posEventsBodySchema>;

/** Payload of a `backup.completed` / `backup.failed` event (entity_type `backup`). */
export const posBackupPayloadSchema = z.object({
  destination: z.enum(BACKUP_DESTINATIONS).catch('other'),
  file_name: z.string().max(255).nullish(),
  size_bytes: z.number().int().nonnegative().nullish(),
  error: z.string().max(500).nullish(),
  occurred_at: z.iso.datetime({ offset: true }),
});
export type PosBackupPayload = z.infer<typeof posBackupPayloadSchema>;

export const posHeartbeatSchema = z.looseObject({
  pos_hash: z.string().min(1),
  pos_id: z.string().nullable().optional(),
  app_version: z.string().default(''),
  device_name: z.string().default(''),
  active_orders: z.number().int().nonnegative().default(0),
  today_sales: z.number().default(0),
  today_bills: z.number().int().nonnegative().default(0),
  /** Only when the details changed; POS versions before this field never send it. */
  business: posBusinessSchema.optional().catch(undefined),
  sent_at: z.string(),
});
export type PosHeartbeatBody = z.infer<typeof posHeartbeatSchema>;

export const posCommandResultSchema = z.object({
  version: z.number().int(),
  correlation_id: z.string(),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z.string().optional(),
  completed_at: z.string(),
});
export type PosCommandResult = z.infer<typeof posCommandResultSchema>;

export const posLicenceRequestSchema = z.object({
  pos_hash: z.string().min(1),
  /** sha256 hex of the computer's hardware ID, salted by the POS. */
  machine_id_hash: z.string().regex(/^[0-9a-f]{64}$/),
  app_version: z.string().max(40).default(''),
  /** Paid features switched on at this POS, so ones in use before add-ons are kept for free. */
  enabled_features: z.array(z.string().max(64)).max(20).optional(),
});
export type PosLicenceRequest = z.infer<typeof posLicenceRequestSchema>;

/** `202` answer to a licence check-in from a store waiting for activation; there is no token. */
export const posLicencePendingSchema = z.object({
  status: z.literal('activation_pending'),
  store_code: z.string(),
});
export type PosLicencePending = z.infer<typeof posLicencePendingSchema>;

/** Asks for a code the owner types in the owner portal to move this POS to their store. */
export const posLinkCodeRequestSchema = z.object({
  machine_id_hash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type PosLinkCodeRequest = z.infer<typeof posLinkCodeRequestSchema>;

const recoveryEmail = z.email().trim().toLowerCase().max(255);

/** Recovering a café on a reinstalled POS: the owner's portal email and password. */
export const posRecoverySignInSchema = z.object({
  email: recoveryEmail,
  password: z.string().min(1).max(128),
});
export type PosRecoverySignIn = z.infer<typeof posRecoverySignInSchema>;

/** Asks for a code emailed to an owner's address or a café's confirmed address. */
export const posRecoveryEmailCodeSchema = z.object({ email: recoveryEmail });
export type PosRecoveryEmailCode = z.infer<typeof posRecoveryEmailCodeSchema>;

export const posRecoveryEmailSignInSchema = z.object({
  email: recoveryEmail,
  code: z.string().regex(/^\d{6}$/),
});
export type PosRecoveryEmailSignIn = z.infer<typeof posRecoveryEmailSignInSchema>;

/** A one-time code from Restrovia support, `RV-XXXX-XXXX`; spaces, dashes and case are ignored. */
export const posRecoverySupportCodeSchema = z.object({ code: z.string().trim().min(8).max(24) });
export type PosRecoverySupportCode = z.infer<typeof posRecoverySupportCodeSchema>;

/** The second step for an owner with two-step sign-in: an app code or a recovery code. */
export const posRecoveryTwoFactorSchema = z
  .object({
    challenge: z.string().min(1).max(4000),
    code: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    recovery_code: z.string().trim().min(8).max(20).optional(),
  })
  .refine((v) => !v.code !== !v.recovery_code, 'send either code or recovery_code');
export type PosRecoveryTwoFactor = z.infer<typeof posRecoveryTwoFactorSchema>;

/** Moves this POS into the café the sign-in chose. */
export const posRecoverSchema = z.object({
  ticket: z.string().min(1).max(8000),
  store_id: z.uuid(),
  mode: z.enum(POS_RECOVERY_MODES),
  /** With `replace`: the computer to switch off. Needed only when the café has more than one. */
  replace_device_id: z.uuid().nullish(),
  machine_id_hash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type PosRecover = z.infer<typeof posRecoverSchema>;

/** Keeps this POS's own new store as another outlet of the owner who signed in. */
export const posRecoverNewOutletSchema = z.object({
  ticket: z.string().min(1).max(8000),
  /** One of the owner's cafés whose customer book the new outlet shares. */
  share_customers_with: z.uuid().nullish(),
});
export type PosRecoverNewOutlet = z.infer<typeof posRecoverNewOutletSchema>;

const menuRow = z.record(z.string(), z.unknown());

/** Payload of a `menu.snapshot` event (entity_type `menu`): the POS menu as the counter has it. */
export const posMenuSnapshotSchema = z.object({
  version: z.literal(1),
  generated_at: z.iso.datetime({ offset: true }),
  sync_enabled: z.boolean(),
  portal_editing: z.boolean(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  categories: z.array(menuRow).max(2_000),
  products: z.array(menuRow).max(10_000),
  variants: z.array(menuRow).max(30_000),
  addon_groups: z.array(menuRow).max(2_000),
  addons: z.array(menuRow).max(20_000),
  addon_group_products: z.array(menuRow).max(60_000),
  category_addon_groups: z.array(menuRow).max(10_000),
  /** Hours an item or category is offered; older POS versions don't send it. */
  schedules: z.array(menuRow).max(5_000).default([]),
});
export type PosMenuSnapshot = z.infer<typeof posMenuSnapshotSchema>;

/** Payload of a `menu.sync_state` event: the café turned menu sync or portal editing on or off. */
export const posMenuSyncStateSchema = z.object({
  sync_enabled: z.boolean(),
  portal_editing: z.boolean(),
  occurred_at: z.iso.datetime({ offset: true }),
});
export type PosMenuSyncState = z.infer<typeof posMenuSyncStateSchema>;

/** The ordering page guests see after scanning a code (FloCafe's ordering site settings). */
export const tableQrOrderingSchema = z.object({
  mode: z.enum(['order', 'menu_only']),
  pay_note: z.string().max(300),
  call_waiter: z.boolean(),
  request_bill: z.boolean(),
  counter_ordering: z.boolean(),
  ask_name: z.boolean(),
  ask_phone: z.boolean(),
});
export type TableQrOrdering = z.infer<typeof tableQrOrderingSchema>;

/** The loyalty card programme (restrovia-pos shared/restrovia-loyalty.ts); the POS checks it again. */
export const loyaltyProgrammeSchema = z
  .object({
    enabled: z.boolean(),
    name: z.string().trim().min(1).max(60),
    colour: z.union([z.literal(''), z.string().regex(/^#[0-9a-fA-F]{6}$/)]),
    min_bill: z.number().min(0).max(100_000),
    one_per_day: z.boolean(),
    expiry_days: z.number().int().min(1).max(3650).nullable(),
    tiers: z
      .array(
        z.object({
          stamps: z.number().int().min(1).max(100),
          reward: z.string().trim().min(1).max(60),
          amount: z.number().min(0).max(100_000),
        }),
      )
      .max(5),
    /** A slip after the receipt lets a guest with no card claim that bill's stamp. */
    receipt_qr: z.boolean().default(true),
  })
  .refine((p) => p.tiers.every((t, i) => i === 0 || t.stamps > p.tiers[i - 1]!.stamps), {
    message: 'Each reward needs more stamps than the one before',
  })
  .refine((p) => !p.enabled || p.tiers.length > 0, {
    message: 'Add at least one reward before switching the programme on',
  });
export type LoyaltyProgramme = z.infer<typeof loyaltyProgrammeSchema>;

/** The POS's loyalty card state: the programme and counts, never a member's details. */
export const tableQrLoyaltySchema = z.object({
  allowed: z.boolean(),
  programme: loyaltyProgrammeSchema,
  members: z.number().int().min(0),
  rewards_ready: z.number().int().min(0),
});
export type TableQrLoyalty = z.infer<typeof tableQrLoyaltySchema>;

/** Distances a café can choose for Location check, in metres (restrovia-pos shared/restrovia-location-check.ts). */
export const LOCATION_RADII = [100, 200, 300, 500, 1000] as const;

/**
 * Location check: Table QR orders from a phone outside the café are refused. The POS checks it
 * again; `unsure` says what happens to an order with no location or a vague one.
 */
export const tableQrLocationSchema = z
  .object({
    enabled: z.boolean(),
    lat: z.number().min(-90).max(90).nullable(),
    lng: z.number().min(-180).max(180).nullable(),
    radius_m: z.literal(LOCATION_RADII),
    unsure: z.enum(['staff', 'refuse']),
  })
  .refine((l) => (l.lat === null) === (l.lng === null), {
    message: 'Set both the latitude and the longitude, or neither',
  })
  .refine((l) => !l.enabled || l.lat !== null, {
    message: 'Set the café’s location before switching the check on',
  });
export type TableQrLocation = z.infer<typeof tableQrLocationSchema>;

/** Payload of a `table_qr.snapshot` event (entity_type `table_qr`): the POS's tables and QR codes. */
export const posTableQrSnapshotSchema = z.object({
  version: z.literal(1),
  generated_at: z.iso.datetime({ offset: true }),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  store_name: z.string().max(200),
  gateway: z.object({
    connection: z.string().max(40),
    ordering: z.string().max(20),
    domain: z.string().max(253).nullable(),
    /** The ordering server passes guests' locations on; older servers and POS versions don't say. */
    location_check: z.boolean().optional(),
  }),
  tables: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        number: z.string().max(100),
        floor: z.string().max(100).nullable(),
        capacity: z.number().int().nullable(),
        /** False for a removed table the owner can restore; older POS versions send active ones only. */
        active: z.boolean().default(true),
      }),
    )
    .max(2_000),
  codes: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        kind: z.enum(['table', 'counter']),
        table_id: z.string().max(100).nullable(),
        label: z.string().max(200),
        enabled: z.boolean(),
        link: z.url().max(500).nullable(),
        created_at: z.string().max(40),
        rotated_at: z.string().max(40).nullable(),
      }),
    )
    .max(2_001),
  design: z.record(z.string(), z.unknown()),
  /** The table page settings; older POS versions don't send it. */
  page: z.record(z.string(), z.unknown()).optional(),
  /** What guests can do on the ordering page; older POS versions don't send it. */
  ordering: tableQrOrderingSchema.optional().catch(undefined),
  /** Restrovia's Table QR rules; older POS versions don't send them. */
  rules: z.object({ only_tables_in_use: z.boolean() }).optional().catch(undefined),
  /** The loyalty card; POS versions before it don't send it. */
  loyalty: tableQrLoyaltySchema.optional().catch(undefined),
  /** Location check; POS versions before it don't send it. */
  location: tableQrLocationSchema.optional().catch(undefined),
});
export type PosTableQrSnapshot = z.infer<typeof posTableQrSnapshotSchema>;

/** FloCafe's table id format; the portal makes the id of a table it adds. */
export const POS_TABLE_ID = /^tbl-[0-9a-f]{8}$/;

const tableName = z.string().trim().min(1).max(100);
const floorName = z.string().trim().min(1).max(100);
const seats = z.number().int().min(1).max(999);
const posTableId = z.string().min(1).max(100);

/** One change an owner makes to Table QR in the portal; the POS applies it. */
export const tableQrActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('enable'), code_id: z.string().min(1).max(100), enabled: z.boolean() }),
  z.object({ type: z.literal('replace'), target: z.string().min(1).max(100) }),
  z.object({ type: z.literal('design'), design: z.record(z.string(), z.unknown()) }),
  z.object({ type: z.literal('page'), page: z.record(z.string(), z.unknown()) }),
  z.object({
    type: z.literal('table.create'),
    table_id: z.string().regex(POS_TABLE_ID),
    number: tableName,
    floor: floorName.nullable().optional(),
    capacity: seats.optional(),
  }),
  z.object({
    type: z.literal('table.update'),
    table_id: posTableId,
    number: tableName.optional(),
    floor: floorName.nullable().optional(),
    capacity: seats.optional(),
  }),
  z.object({ type: z.literal('table.remove'), table_id: posTableId }),
  z.object({ type: z.literal('table.restore'), table_id: posTableId }),
  z.object({ type: z.literal('floor.rename'), from: floorName, to: floorName }),
  z.object({ type: z.literal('ordering'), ordering: tableQrOrderingSchema.partial() }),
  z.object({ type: z.literal('rules'), only_tables_in_use: z.boolean() }),
  z.object({ type: z.literal('connect') }),
  z.object({ type: z.literal('loyalty'), programme: loyaltyProgrammeSchema }),
  z.object({ type: z.literal('location'), location: tableQrLocationSchema }),
]);
export type TableQrAction = z.infer<typeof tableQrActionSchema>;

/** Payload of the `table_qr.apply` command. */
export const tableQrApplyCommandSchema = z.object({
  change_id: z.uuid(),
  actions: z.array(tableQrActionSchema).min(1).max(200),
});
export type TableQrApplyCommand = z.infer<typeof tableQrApplyCommandSchema>;

/** Payload of the `menu.set_availability` command. */
export const menuAvailabilityCommandSchema = z.object({
  product_id: z.string().min(1).max(64),
  available: z.boolean(),
});
export type MenuAvailabilityCommand = z.infer<typeof menuAvailabilityCommandSchema>;
