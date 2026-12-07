import { z } from 'zod';
import { CUSTOMER_SYNC } from '@restrovia/shared';

const SQLITE_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/;
const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * A POS time: ISO with an offset, or SQLite's `CURRENT_TIMESTAMP` form, which has no zone and is
 * UTC. Anything else is rejected rather than guessed.
 */
export function parsePosTime(value: string): Date | null {
  const iso = SQLITE_TIME.test(value) ? `${value.replace(' ', 'T')}Z` : value;
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(iso)) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The phone in E.164 if it is one (the POS saves E.164); otherwise null, so it is never matched. */
export function phoneE164(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const compact = phone.replace(/[\s().-]/g, '');
  return E164.test(compact) ? compact : null;
}

const posTime = z
  .string()
  .max(40)
  .refine((v) => parsePosTime(v) !== null, 'not a POS time')
  .transform((v) => parsePosTime(v)!);
const optionalTime = posTime.nullable().optional().default(null);
const amount = z.number().finite().min(-1e11).max(1e11);
const id = z.string().min(1).max(128);
const count = z.number().int().min(0).max(1_000_000);
const rev = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

const removedRecord = z.object({ id, rev, removed_on_pos: z.literal(true) });

/** Exactly the fields the POS allow-list sends; anything else in the payload is dropped. */
const fullRecord = z.object({
  id,
  rev,
  name: z.string().max(200).default(''),
  phone: z.string().max(32).nullable().optional().default(null),
  country_code: z.string().max(8).nullable().optional().default(null),
  email: z.string().max(320).nullable().optional().default(null),
  is_active: z.boolean().default(true),
  created_at: optionalTime,
  updated_at: optionalTime,
  visit_count: z.number().int().min(0).max(10_000_000).default(0),
  total_spend: amount.min(0).default(0),
  first_visit_at: optionalTime,
  last_visit_at: optionalTime,
  loyalty_points: amount.default(0),
  tags: z
    .record(z.string().max(64), z.number().finite().min(0))
    .refine((t) => Object.keys(t).length <= 100, 'too many tags')
    .default({}),
  top_items: z.array(z.string().max(200)).max(5).default([]),
  loyalty_card: z
    .object({
      stamps: count,
      total_stamps: count,
      rewards_ready: count,
      rewards_used: count,
      offers: z.boolean(),
      source: z.string().max(32).nullable(),
      joined_at: optionalTime,
      last_stamp_at: optionalTime,
    })
    .nullable()
    .optional()
    .default(null),
});

export const syncBatchSchema = z
  .object({
    db_id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    epoch: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    sent_at: z.string().max(40).optional(),
    customers: z
      .array(z.union([removedRecord, fullRecord]))
      .min(1)
      .max(CUSTOMER_SYNC.maxBatch),
  })
  .refine((b) => new Set(b.customers.map((c) => c.id)).size === b.customers.length, {
    message: 'duplicate customer id',
    path: ['customers'],
  });

export type SyncBatch = z.infer<typeof syncBatchSchema>;
export type SyncRecord = SyncBatch['customers'][number];
export type FullRecord = z.infer<typeof fullRecord>;

export const isRemoved = (r: SyncRecord): r is z.infer<typeof removedRecord> =>
  'removed_on_pos' in r && r.removed_on_pos === true;
