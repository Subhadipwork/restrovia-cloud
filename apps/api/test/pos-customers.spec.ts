/** Customer sync from the POS: never-deleted store customers and per-brand profiles. */
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { CUSTOMER_SYNC } from '@restrovia/shared';
import * as schema from '../src/db/schema/index.js';
import { createTestApp, posCall, registerPos, resetDatabase, testDatabaseUrl } from './helpers.js';

const url = testDatabaseUrl();
const ROUTE = '/api/pos/customers/sync';

let pool: Pool;
let db: NodePgDatabase<typeof schema>;
let app: NestExpressApplication;
type Pos = Awaited<ReturnType<typeof registerPos>>;

beforeAll(async () => {
  ({ pool, db } = await resetDatabase(url));
  app = await createTestApp(url);
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

async function allowCustomerSync(storeId: string) {
  const [addon] = await db
    .select()
    .from(schema.addons)
    .where(eq(schema.addons.code, 'customer_sync'));
  await db
    .insert(schema.storeAddons)
    .values({ storeId, addonId: addon.id, status: 'active', source: 'free' });
}

async function newPos(allowed = true) {
  const pos = await registerPos(app);
  if (allowed) await allowCustomerSync(pos.storeId);
  return pos;
}

/** A second computer of the same store, with its own POS database. */
async function sameStorePos(of: Pos) {
  const pos = await registerPos(app);
  await db
    .update(schema.posDevices)
    .set({ storeId: of.storeId })
    .where(eq(schema.posDevices.id, pos.posId));
  return { ...pos, storeId: of.storeId };
}

const token = () => randomUUID().replace(/-/g, '');

function customer(id: string, rev: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    rev,
    name: 'Riya Sen',
    phone: '+919812345210',
    country_code: '+91',
    email: 'riya@example.com',
    is_active: true,
    created_at: '2026-11-01 10:00:00',
    updated_at: '2026-12-01 10:00:00',
    visit_count: 3,
    total_spend: 1250.5,
    first_visit_at: '2026-11-01 10:00:00',
    last_visit_at: '2026-12-01 10:00:00',
    loyalty_points: 40,
    tags: { coffee: 3 },
    top_items: ['Cold Coffee'],
    ...overrides,
  };
}

function send(
  pos: Pos,
  customers: unknown[],
  source: { dbId: string; epoch: string } = { dbId: 'db-default-1', epoch: 'epoch-default-1' },
) {
  return posCall(app, pos, 'POST', ROUTE, {
    db_id: source.dbId,
    epoch: source.epoch,
    sent_at: new Date().toISOString(),
    customers,
  });
}

const newSource = () => ({ dbId: `db-${token()}`, epoch: `ep-${token()}` });

async function rowsFor(storeId: string) {
  return db.select().from(schema.storeCustomers).where(eq(schema.storeCustomers.storeId, storeId));
}

async function profile(id: string) {
  const [row] = await db
    .select()
    .from(schema.customerProfiles)
    .where(eq(schema.customerProfiles.id, id));
  return row;
}

async function brandOf(storeId: string) {
  const [store] = await db.select().from(schema.stores).where(eq(schema.stores.id, storeId));
  return store.brandId;
}

describe('POST /api/pos/customers/sync', () => {
  it('stores the stamp card of a loyalty member, and clears it when they leave', async () => {
    const pos = await newPos();
    const source = newSource();
    const card = {
      stamps: 3,
      total_stamps: 8,
      rewards_ready: 1,
      rewards_used: 1,
      offers: true,
      source: 'receipt',
      joined_at: '2026-12-01 10:00:00',
      last_stamp_at: '2026-12-05 12:30:00',
    };
    await send(pos, [customer('cust-card', 1, { loyalty_card: card })], source).expect(200);
    let [row] = await rowsFor(pos.storeId);
    expect(row.loyaltyCard).toEqual({
      ...card,
      joined_at: '2026-12-01T10:00:00.000Z',
      last_stamp_at: '2026-12-05T12:30:00.000Z',
    });

    await send(pos, [customer('cust-card', 2, { loyalty_card: null })], source).expect(200);
    [row] = await rowsFor(pos.storeId);
    expect(row.loyaltyCard).toBeNull();

    await send(
      pos,
      [customer('cust-card', 3, { loyalty_card: { ...card, stamps: -1 } })],
      source,
    ).expect(400);
    [row] = await rowsFor(pos.storeId);
    expect(row.srcRev).toBe(2);
  });

  it('needs the customer_sync add-on', async () => {
    const pos = await newPos(false);
    const res = await send(pos, [customer('cust-1', 1)]).expect(403);
    expect(res.body).toMatchObject({ error: 'addon_required', addon: 'customer_sync' });
    expect(await rowsFor(pos.storeId)).toHaveLength(0);
  });

  it('stores a customer, creates a brand and a profile, and reads SQLite times as UTC', async () => {
    const pos = await newPos();
    const res = await send(
      pos,
      [customer('cust-1', 1, { notes: 'secret', address: 'Flat 4' })],
      newSource(),
    ).expect(200);
    expect(res.body).toEqual({ accepted: 1, removed: 0, skipped: 0 });

    const [row] = await rowsFor(pos.storeId);
    expect(row).toMatchObject({
      posCustomerId: 'cust-1',
      name: 'Riya Sen',
      phoneE164: '+919812345210',
      visitCount: 3,
      totalSpend: '1250.50',
      loyaltyPoints: '40.00',
      tags: { coffee: 3 },
      topItems: ['Cold Coffee'],
    });
    expect(row.lastVisitAt?.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    expect(JSON.stringify(row)).not.toContain('secret');
    expect(JSON.stringify(row)).not.toContain('Flat 4');

    const brandId = await brandOf(pos.storeId);
    expect(brandId).toBeTruthy();
    expect(await profile(row.profileId)).toMatchObject({
      brandId,
      phoneE164: '+919812345210',
      displayName: 'Riya Sen',
      outletsCount: 1,
      visitCount: 3,
      totalSpend: '1250.50',
      currency: 'INR',
    });
  });

  it('skips a resend or an older revision, and applies a newer one', async () => {
    const pos = await newPos();
    const src = newSource();
    await send(pos, [customer('cust-1', 5)], src).expect(200);

    expect(
      (await send(pos, [customer('cust-1', 5, { name: 'Again' })], src).expect(200)).body,
    ).toEqual({ accepted: 0, removed: 0, skipped: 1 });
    await send(pos, [customer('cust-1', 4, { name: 'Older' })], src).expect(200);
    expect((await rowsFor(pos.storeId))[0].name).toBe('Riya Sen');

    await send(pos, [customer('cust-1', 6, { name: 'Riya S' })], src).expect(200);
    expect((await rowsFor(pos.storeId))[0]).toMatchObject({ name: 'Riya S', srcRev: 6 });
  });

  it('accepts a lower revision from a new epoch (after a backup restore)', async () => {
    const pos = await newPos();
    const src = newSource();
    await send(pos, [customer('cust-1', 900)], src).expect(200);
    const restored = { dbId: src.dbId, epoch: `ep-${token()}` };
    await send(pos, [customer('cust-1', 3, { name: 'After restore' })], restored).expect(200);
    const rows = await rowsFor(pos.storeId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'After restore', srcEpoch: restored.epoch, srcRev: 3 });
  });

  it('links the same phone at two outlets of one brand into one profile', async () => {
    const a = await newPos();
    const b = await newPos();
    await send(a, [customer('cust-a', 1, { visit_count: 7, total_spend: 700 })], newSource());
    await db
      .update(schema.stores)
      .set({ brandId: await brandOf(a.storeId) })
      .where(eq(schema.stores.id, b.storeId));
    await send(
      b,
      [
        customer('cust-b', 1, {
          name: 'Riya',
          visit_count: 5,
          total_spend: 500,
          last_visit_at: '2026-12-03 09:00:00',
        }),
      ],
      newSource(),
    ).expect(200);

    const [rowA] = await rowsFor(a.storeId);
    const [rowB] = await rowsFor(b.storeId);
    expect(rowA.profileId).toBe(rowB.profileId);
    expect(await profile(rowA.profileId)).toMatchObject({
      outletsCount: 2,
      visitCount: 12,
      totalSpend: '1200.00',
      displayName: 'Riya',
    });
    expect((await profile(rowA.profileId)).lastVisitAt?.toISOString()).toBe(
      '2026-12-03T09:00:00.000Z',
    );
  });

  it('never links the same phone at two unrelated restaurants', async () => {
    const a = await newPos();
    const b = await newPos();
    await send(a, [customer('cust-1', 1)], newSource()).expect(200);
    await send(b, [customer('cust-1', 1)], newSource()).expect(200);
    const [rowA] = await rowsFor(a.storeId);
    const [rowB] = await rowsFor(b.storeId);
    expect(await brandOf(a.storeId)).not.toBe(await brandOf(b.storeId));
    expect(rowA.profileId).not.toBe(rowB.profileId);
    expect((await profile(rowA.profileId)).outletsCount).toBe(1);
  });

  it('keeps customers of two POS databases in one store apart, even with the same POS id', async () => {
    const first = await newPos();
    const second = await sameStorePos(first);
    await send(first, [customer('1', 1, { visit_count: 2 })], newSource()).expect(200);
    await send(second, [customer('1', 1, { visit_count: 4 })], newSource()).expect(200);
    const rows = await rowsFor(first.storeId);
    expect(rows).toHaveLength(2);
    expect(rows[0].profileId).toBe(rows[1].profileId);
    expect(await profile(rows[0].profileId)).toMatchObject({ outletsCount: 1, visitCount: 6 });
  });

  it('keeps a customer the POS removed, and clears the mark when it comes back', async () => {
    const pos = await newPos();
    const src = newSource();
    await send(pos, [customer('cust-1', 1)], src).expect(200);
    const res = await send(pos, [{ id: 'cust-1', rev: 2, removed_on_pos: true }], src).expect(200);
    expect(res.body).toEqual({ accepted: 0, removed: 1, skipped: 0 });

    const [row] = await rowsFor(pos.storeId);
    expect(row.removedOnPosAt).toBeInstanceOf(Date);
    expect(row.name).toBe('Riya Sen');
    expect((await profile(row.profileId)).visitCount).toBe(3);

    await send(pos, [customer('cust-1', 3)], src).expect(200);
    expect((await rowsFor(pos.storeId))[0].removedOnPosAt).toBeNull();
  });

  it('ignores a removal of a customer the cloud never had', async () => {
    const pos = await newPos();
    const res = await send(pos, [{ id: 'ghost', rev: 1, removed_on_pos: true }], newSource());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ accepted: 0, removed: 0, skipped: 1 });
    expect(await rowsFor(pos.storeId)).toHaveLength(0);
  });

  it('moves a customer whose phone changed to the new profile and empties the old one', async () => {
    const pos = await newPos();
    const src = newSource();
    await send(pos, [customer('cust-1', 1)], src).expect(200);
    const oldProfile = (await rowsFor(pos.storeId))[0].profileId;
    await send(pos, [customer('cust-1', 2, { phone: '+919800011122' })], src).expect(200);
    const [row] = await rowsFor(pos.storeId);
    expect(row.profileId).not.toBe(oldProfile);
    expect(await profile(oldProfile)).toMatchObject({ outletsCount: 0, visitCount: 0 });
    expect(await profile(row.profileId)).toMatchObject({
      phoneE164: '+919800011122',
      outletsCount: 1,
    });
  });

  it('gives customers without a usable phone a profile of their own', async () => {
    const pos = await newPos();
    const src = newSource();
    await send(
      pos,
      [customer('cust-1', 1, { phone: null }), customer('cust-2', 1, { phone: '12345' })],
      src,
    ).expect(200);
    const rows = await rowsFor(pos.storeId);
    expect(rows.map((r) => r.phoneE164)).toEqual([null, null]);
    expect(rows[0].profileId).not.toBe(rows[1].profileId);

    await send(pos, [customer('cust-1', 2, { phone: null, name: 'Walk-in' })], src).expect(200);
    const again = (await rowsFor(pos.storeId)).find((r) => r.posCustomerId === 'cust-1')!;
    expect(again.profileId).toBe(rows.find((r) => r.posCustomerId === 'cust-1')!.profileId);
  });

  it('leaves an owner-locked profile link alone', async () => {
    const pos = await newPos();
    const src = newSource();
    await send(pos, [customer('cust-1', 1)], src).expect(200);
    const [row] = await rowsFor(pos.storeId);
    await db
      .update(schema.storeCustomers)
      .set({ profileLocked: true })
      .where(eq(schema.storeCustomers.id, row.id));
    await send(pos, [customer('cust-1', 2, { phone: '+919811100000' })], src).expect(200);
    expect((await rowsFor(pos.storeId))[0].profileId).toBe(row.profileId);
  });

  it('keeps an erased customer blank when the POS sends it again', async () => {
    const pos = await newPos();
    const src = newSource();
    await send(pos, [customer('cust-1', 1)], src).expect(200);
    await db
      .update(schema.storeCustomers)
      .set({ erasedAt: new Date(), name: '', phone: null, phoneE164: null, email: null })
      .where(eq(schema.storeCustomers.storeId, pos.storeId));
    await send(pos, [customer('cust-1', 2, { visit_count: 9 })], src).expect(200);
    expect((await rowsFor(pos.storeId))[0]).toMatchObject({
      name: '',
      phone: null,
      email: null,
      visitCount: 9,
    });
  });

  it('leaves brand spend empty when outlets use different currencies', async () => {
    const a = await newPos();
    const b = await newPos();
    await send(a, [customer('cust-a', 1)], newSource()).expect(200);
    await db
      .update(schema.stores)
      .set({ brandId: await brandOf(a.storeId), currency: 'AED' })
      .where(eq(schema.stores.id, b.storeId));
    await send(b, [customer('cust-b', 1)], newSource()).expect(200);
    const [rowA] = await rowsFor(a.storeId);
    expect(await profile(rowA.profileId)).toMatchObject({
      outletsCount: 2,
      currency: null,
      totalSpend: null,
    });
  });

  it('refuses to delete a store customer, even directly in the database', async () => {
    const pos = await newPos();
    await send(pos, [customer('cust-1', 1)], newSource()).expect(200);
    await expect(
      db.delete(schema.storeCustomers).where(eq(schema.storeCustomers.storeId, pos.storeId)),
    ).rejects.toThrow();
    expect(await rowsFor(pos.storeId)).toHaveLength(1);
  });

  it('rejects bad batches', async () => {
    const pos = await newPos();
    const tooMany = Array.from({ length: CUSTOMER_SYNC.maxBatch + 1 }, (_, i) =>
      customer(`c-${i}`, 1),
    );
    await send(pos, tooMany, newSource()).expect(400);
    await send(pos, [customer('dup', 1), customer('dup', 2)], newSource()).expect(400);
    await send(
      pos,
      [customer('c', 1, { last_visit_at: '2026-12-01T10:00:00' })],
      newSource(),
    ).expect(400);
    await send(pos, [], newSource()).expect(400);
    expect(await rowsFor(pos.storeId)).toHaveLength(0);
  });

  it('rate-limits each POS computer on its own', async () => {
    const busy = await newPos();
    const src = newSource();
    for (let i = 1; i <= 30; i++) await send(busy, [customer('cust-1', i)], src).expect(200);
    await send(busy, [customer('cust-1', 31)], src).expect(429);
    await send(await newPos(), [customer('cust-1', 1)], newSource()).expect(200);
  });

  it('records each POS database as a sync source', async () => {
    const pos = await newPos();
    const src = newSource();
    await send(pos, [customer('cust-1', 1)], src).expect(200);
    const [source] = await db
      .select()
      .from(schema.customerSyncSources)
      .where(
        and(
          eq(schema.customerSyncSources.storeId, pos.storeId),
          eq(schema.customerSyncSources.sourceDbId, src.dbId),
        ),
      );
    expect(source).toMatchObject({ deviceId: pos.posId, currentEpoch: src.epoch });
  });
});
