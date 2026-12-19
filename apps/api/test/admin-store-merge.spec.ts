/** Admin tools for a café registered twice: possible duplicates, Merge into, Restore store. */
import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import request from 'supertest';
import { SYSTEM_ROLE_IDS } from '@restrovia/shared';
import { CryptoService } from '../src/crypto/crypto.service.js';
import * as schema from '../src/db/schema/index.js';
import {
  createTestApp,
  eventsBody,
  orderEvent,
  orderSnapshot,
  posCall,
  registerPos,
  resetDatabase,
  testDatabaseUrl,
} from './helpers.js';

const url = testDatabaseUrl();
let pool: Pool;
let db: NodePgDatabase<typeof schema>;
let app: NestExpressApplication;

const ADMIN_CSRF = { 'X-Restrovia-Admin': '1' };
const PASSWORD = 'tea garden 42';
const DAY = 86_400_000;

type Pos = Awaited<ReturnType<typeof registerPos>>;
type Agent = ReturnType<typeof request.agent>;

beforeAll(async () => {
  ({ pool, db } = await resetDatabase(url));
  process.env.ADMIN_LOGIN_LIMIT = '1000';
  app = await createTestApp(url);
  await db
    .insert(schema.plans)
    .values({ code: 'outlet_yearly', name: 'Outlet yearly', price: '9999.00', interval: 'year' });
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

const unique = () => randomUUID().slice(0, 8);

/** A POS in a store of its own; every registered store has the same test business, so reset it. */
async function newPos(details: Partial<typeof schema.stores.$inferInsert> = {}): Promise<Pos> {
  const pos = await registerPos(app);
  const n = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  await db
    .update(schema.stores)
    .set({
      name: `Café ${unique()}`,
      email: `cafe-${unique()}@example.com`,
      phone: `+91 7${n}`,
      address: `Street ${unique()}`,
      ...details,
    })
    .where(eq(schema.stores.id, pos.storeId));
  return pos;
}

async function adminAgent(role: 'support' | 'sales' = 'support'): Promise<Agent> {
  const crypto = app.get(CryptoService);
  const [admin] = await db
    .insert(schema.admins)
    .values({
      name: 'Support',
      email: `support-${unique()}@restrovia.test`,
      roleId: SYSTEM_ROLE_IDS[role],
      passwordHash: await crypto.hashPassword(PASSWORD),
    })
    .returning();
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/admin/auth/login')
    .set(ADMIN_CSRF)
    .send({ email: admin.email, password: PASSWORD })
    .expect(200);
  return agent;
}

async function addOwner(storeId: string, isPrimary = true) {
  const [owner] = await db
    .insert(schema.owners)
    .values({ name: 'Owner', email: `owner-${unique()}@example.com` })
    .returning();
  await db
    .insert(schema.storeMembers)
    .values({ storeId, ownerId: owner.id, role: 'owner', isPrimary });
  return owner;
}

async function activatePlan(storeId: string, maxDevices = 1) {
  const [plan] = await db
    .insert(schema.plans)
    .values({
      code: `plan_${unique()}`,
      name: 'Café plan',
      price: '999.00',
      interval: 'month',
      maxDevices,
    })
    .returning();
  await db
    .update(schema.subscriptions)
    .set({ status: 'cancelled' })
    .where(eq(schema.subscriptions.storeId, storeId));
  await db.insert(schema.subscriptions).values({
    storeId,
    planId: plan.id,
    status: 'active',
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 300 * DAY),
  });
}

const seen = (pos: Pos, at: Date, machine?: string) =>
  db
    .update(schema.posDevices)
    .set({ lastHeartbeatAt: at, ...(machine && { machineIdHash: machine }) })
    .where(eq(schema.posDevices.id, pos.posId));

const sendOrder = (pos: Pos, id: number, total: number) =>
  posCall(
    app,
    pos,
    'POST',
    '/api/pos/events',
    eventsBody(pos, [orderEvent(orderSnapshot(id, { total }))]),
  ).expect(200);

async function allowCustomerSync(storeId: string) {
  const [addon] = await db
    .select()
    .from(schema.addons)
    .where(eq(schema.addons.code, 'customer_sync'));
  await db
    .insert(schema.storeAddons)
    .values({ storeId, addonId: addon.id, status: 'active', source: 'free' });
}

const customer = (id: string, rev: number, phone: string, name = 'Riya Sen') => ({
  id,
  rev,
  name,
  phone,
  country_code: '+91',
  email: null,
  is_active: true,
  created_at: '2026-11-01 10:00:00',
  updated_at: '2026-12-01 10:00:00',
  visit_count: 2,
  total_spend: 500,
  first_visit_at: '2026-11-01 10:00:00',
  last_visit_at: '2026-12-01 10:00:00',
  loyalty_points: 0,
  tags: {},
  top_items: [],
});

const sendCustomers = (pos: Pos, dbId: string, epoch: string, customers: unknown[]) =>
  posCall(app, pos, 'POST', '/api/pos/customers/sync', {
    db_id: dbId,
    epoch,
    sent_at: new Date().toISOString(),
    customers,
  }).expect(200);

const storeOf = (id: string) => db.query.stores.findFirst({ where: eq(schema.stores.id, id) });
const deviceOf = (id: string) =>
  db.query.posDevices.findFirst({ where: eq(schema.posDevices.id, id) });
const customersOf = (storeId: string) =>
  db.select().from(schema.storeCustomers).where(eq(schema.storeCustomers.storeId, storeId));

describe('possible duplicates', () => {
  it('finds stores with the same phone, email, name and address, or owner and name', async () => {
    const admin = await adminAgent();
    const first = await newPos({ phone: '+91 98111 22233' });
    const samePhone = await newPos({ phone: '9811122233' });
    const sameEmail = await newPos({ email: 'shared@example.com' });
    const sameEmailToo = await newPos({ email: 'SHARED@example.com' });
    const place = { name: 'Corner Chai', address: '12 Park Street' };
    const samePlace = await newPos(place);
    const samePlaceToo = await newPos({ name: ' corner chai', address: '12 PARK STREET' });
    const owned = await newPos({ name: 'Tea Tales' });
    const ownedToo = await newPos({ name: 'Tea Tales' });
    const sameNameOnly = await newPos({ name: 'Tea Tales' });
    const owner = await addOwner(owned.storeId);
    await db
      .insert(schema.storeMembers)
      .values({ storeId: ownedToo.storeId, ownerId: owner.id, role: 'owner' });
    const alone = await newPos();

    const matchesOf = async (pos: Pos) => {
      const res = await admin.get(`/api/admin/stores/${pos.storeId}/duplicates`).expect(200);
      expect(res.body.stores[0].id).toBe(pos.storeId);
      return (res.body.stores as { id: string }[]).slice(1).map((s) => s.id);
    };
    expect(await matchesOf(first)).toEqual([samePhone.storeId]);
    expect(await matchesOf(sameEmail)).toEqual([sameEmailToo.storeId]);
    expect(await matchesOf(samePlaceToo)).toEqual([samePlace.storeId]);
    expect(await matchesOf(owned)).toEqual([ownedToo.storeId]);
    expect(await matchesOf(sameNameOnly)).toEqual([]);
    expect(await matchesOf(alone)).toEqual([]);

    const list = await admin.get('/api/admin/stores?duplicates=true&per_page=100').expect(200);
    const flagged = (list.body.data as { id: string }[]).map((s) => s.id).sort();
    expect(flagged).toEqual(
      [first, samePhone, sameEmail, sameEmailToo, samePlace, samePlaceToo, owned, ownedToo]
        .map((p) => p.storeId)
        .sort(),
    );
    const all = await admin.get('/api/admin/stores?per_page=100').expect(200);
    const row = (id: string) =>
      (all.body.data as { id: string; possible_duplicate: boolean }[]).find((s) => s.id === id);
    expect(row(first.storeId)?.possible_duplicate).toBe(true);
    expect(row(alone.storeId)?.possible_duplicate).toBe(false);

    // A deleted store is no longer a duplicate of anything.
    await db
      .update(schema.stores)
      .set({ status: 'deleted' })
      .where(eq(schema.stores.id, samePhone.storeId));
    expect(await matchesOf(first)).toEqual([]);
  });

  it('suggests keeping the store on a paid plan, else the oldest', async () => {
    const admin = await adminAgent();
    const phone = '+91 90000 11122';
    const older = await newPos({ phone });
    const newer = await newPos({ phone });
    const keep = async () =>
      (await admin.get(`/api/admin/stores/${older.storeId}/duplicates`).expect(200)).body.keep_id;
    expect(await keep()).toBe(older.storeId);
    await activatePlan(newer.storeId);
    expect(await keep()).toBe(newer.storeId);
  });
});

describe('merge into', () => {
  it('moves computers, orders, backups, customers and owners, and keeps the plan', async () => {
    const admin = await adminAgent();
    // The café's store, on a paid plan for one computer, whose computer was formatted.
    const oldPc = await newPos({ name: 'Blue Door' });
    const cafe = oldPc.storeId;
    await activatePlan(cafe, 1);
    const cafeOwner = await addOwner(cafe);
    await allowCustomerSync(cafe);
    await sendOrder(oldPc, 1, 100);
    await sendCustomers(oldPc, 'db-blue-door', 'epoch-001', [
      customer('c1', 1, '+919811100001'),
      customer('c2', 1, '+919811100002'),
    ]);
    await seen(oldPc, new Date(Date.now() - 3 * DAY), 'machine-old');

    // The reinstall registered again: a second store, with a restored copy of the same database.
    const newPc = await newPos({ name: 'Blue Door' });
    const dup = newPc.storeId;
    const dupOwner = await addOwner(dup);
    await allowCustomerSync(dup);
    await sendOrder(newPc, 1, 250);
    await sendOrder(newPc, 2, 80);
    await sendCustomers(newPc, 'db-blue-door', 'epoch-002', [
      customer('c1', 2, '+919811100001'),
      customer('c2', 2, '+919811100002'),
      customer('c3', 1, '+919811100003', 'New Guest'),
    ]);
    await seen(newPc, new Date(), 'machine-new');
    await db.insert(schema.posBackupFiles).values({
      storeId: dup,
      deviceId: newPc.posId,
      installationId: 'install-new',
      runId: randomUUID(),
      kind: 'manual',
      payloadVersion: 'sqlite-full-v1',
      status: 'ready',
      fileName: 'blue-door.db',
      byteCount: 1000,
      sha256: createHash('sha256').update('backup').digest('hex'),
      schemaVersion: 140,
      appVersion: '3.15.0',
      backupCreatedAt: new Date(),
      storagePath: `${dup}/blue-door.db`,
    });
    // A computer the duplicate store had already switched off, with an order of its own.
    const switchedOff = await newPos();
    await sendOrder(switchedOff, 7, 40);
    await db
      .update(schema.orders)
      .set({ storeId: dup })
      .where(eq(schema.orders.deviceId, switchedOff.posId));
    await db
      .update(schema.posDevices)
      .set({ storeId: dup, revokedAt: new Date() })
      .where(eq(schema.posDevices.id, switchedOff.posId));

    const preview = await admin
      .get(`/api/admin/stores/${dup}/merge-preview?target_store_id=${cafe}`)
      .expect(200);
    expect(preview.body.devices).toHaveLength(1);
    expect(preview.body.devices[0].id).toBe(newPc.posId);
    expect(preview.body.devices[0].replaces.id).toBe(oldPc.posId);
    expect(preview.body).toMatchObject({
      retired_devices: 1,
      orders: 3,
      backups: 1,
      customers: { moving: 1, already_there: 2 },
      members: [{ email: dupOwner.email, role: 'owner' }],
      stays: { addons: ['Customer sync'], licence: 'trial' },
    });
    expect((await storeOf(dup))?.status).toBe('active');

    const merged = await admin
      .post(`/api/admin/stores/${dup}/merge`)
      .set(ADMIN_CSRF)
      .send({ target_store_id: cafe })
      .expect(200);
    expect(merged.body.customers).toEqual({ moved: 1, left: 2 });

    const source = await storeOf(dup);
    expect(source).toMatchObject({ status: 'deleted', mergedIntoStoreId: cafe });
    expect((await deviceOf(newPc.posId))?.storeId).toBe(cafe);
    expect((await deviceOf(oldPc.posId))?.revokedAt).not.toBeNull();
    expect(await deviceOf(switchedOff.posId)).toMatchObject({ storeId: cafe });
    const orders = await db.select().from(schema.orders).where(eq(schema.orders.storeId, cafe));
    expect(orders).toHaveLength(4);
    const [backup] = await db
      .select()
      .from(schema.posBackupFiles)
      .where(eq(schema.posBackupFiles.deviceId, newPc.posId));
    expect(backup.storeId).toBe(cafe);

    // c3 joined the café's customer book; c1 and c2 were already there.
    const cafeStore = await storeOf(cafe);
    const kept = await customersOf(cafe);
    expect(kept.map((c) => c.posCustomerId).sort()).toEqual(['c1', 'c2', 'c3']);
    const guest = kept.find((c) => c.posCustomerId === 'c3')!;
    const [guestProfile] = await db
      .select()
      .from(schema.customerProfiles)
      .where(eq(schema.customerProfiles.id, guest.profileId));
    expect(guestProfile.brandId).toBe(cafeStore?.brandId);
    expect(guestProfile.outletsCount).toBe(1);
    expect((await customersOf(dup)).map((c) => c.posCustomerId).sort()).toEqual(['c1', 'c2']);

    // The moved POS sends everyone again under a new epoch, and that updates the café's rows.
    await sendCustomers(newPc, 'db-blue-door', 'epoch-003', [
      customer('c1', 1, '+919811100001', 'Riya S.'),
    ]);
    const c1 = (await customersOf(cafe)).find((c) => c.posCustomerId === 'c1');
    expect(c1?.name).toBe('Riya S.');

    const members = await db
      .select()
      .from(schema.storeMembers)
      .where(eq(schema.storeMembers.storeId, cafe));
    expect(members.find((m) => m.ownerId === cafeOwner.id)?.isPrimary).toBe(true);
    expect(members.find((m) => m.ownerId === dupOwner.id)).toMatchObject({
      role: 'owner',
      isPrimary: false,
    });
    const [plan] = await db
      .select()
      .from(schema.subscriptions)
      .where(
        and(eq(schema.subscriptions.storeId, cafe), eq(schema.subscriptions.status, 'active')),
      );
    expect(plan).toBeTruthy();

    const audit = await db
      .select()
      .from(schema.adminAuditLog)
      .where(eq(schema.adminAuditLog.action, 'store.merged'));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ targetId: dup });
    expect(audit[0].details).toMatchObject({
      store_id: cafe,
      devices_switched_off: [oldPc.posId],
      orders_moved: 3,
      customers_moved: 1,
    });

    const detail = await admin.get(`/api/admin/stores/${dup}`).expect(200);
    expect(detail.body.merged_into).toEqual({ id: cafe, name: 'Blue Door' });

    // Restore brings the store back; the computers that moved stay in the café's store.
    await admin.post(`/api/admin/stores/${dup}/restore`).set(ADMIN_CSRF).expect(200);
    expect(await storeOf(dup)).toMatchObject({ status: 'active', mergedIntoStoreId: null });
    expect((await deviceOf(newPc.posId))?.storeId).toBe(cafe);
    const again = await admin.post(`/api/admin/stores/${dup}/restore`).set(ADMIN_CSRF);
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('store_not_deleted');
  });

  it('refuses when the plan is full of computers that are online', async () => {
    const admin = await adminAgent();
    const kept = await newPos();
    await activatePlan(kept.storeId, 1);
    await seen(kept, new Date());
    const other = await newPos();
    await seen(other, new Date());

    const res = await admin
      .post(`/api/admin/stores/${other.storeId}/merge`)
      .set(ADMIN_CSRF)
      .send({ target_store_id: kept.storeId });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: 'device_limit', max_devices: 1 });
    expect((await storeOf(other.storeId))?.status).toBe('active');
    expect((await deviceOf(other.posId))?.storeId).toBe(other.storeId);
  });

  it('refuses when the store kept already has more computers than its plan allows', async () => {
    const admin = await adminAgent();
    const kept = await newPos();
    await activatePlan(kept.storeId, 1);
    await seen(kept, new Date());
    // A second computer from before a downgrade, offline for days.
    const extra = await newPos();
    await db
      .update(schema.posDevices)
      .set({ storeId: kept.storeId })
      .where(eq(schema.posDevices.id, extra.posId));
    await seen(extra, new Date(Date.now() - 3 * DAY));
    const other = await newPos();

    const preview = await admin.get(
      `/api/admin/stores/${other.storeId}/merge-preview?target_store_id=${kept.storeId}`,
    );
    expect(preview.status).toBe(409);
    expect(preview.body).toMatchObject({ error: 'target_over_limit', max_devices: 1 });
    const res = await admin
      .post(`/api/admin/stores/${other.storeId}/merge`)
      .set(ADMIN_CSRF)
      .send({ target_store_id: kept.storeId });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('target_over_limit');
    expect((await storeOf(other.storeId))?.status).toBe('active');
    expect((await deviceOf(other.posId))?.storeId).toBe(other.storeId);
    expect((await deviceOf(extra.posId))?.revokedAt).toBeNull();
  });

  it('stops counting customers left on a merged store of the same brand', async () => {
    const admin = await adminAgent();
    const kept = await newPos();
    await activatePlan(kept.storeId, 2);
    await allowCustomerSync(kept.storeId);
    await sendCustomers(kept, 'db-green-gate', 'epoch-001', [customer('c1', 1, '+919822200001')]);
    // The same owner's second store in the café's brand, with a copy of the same database.
    const other = await newPos();
    const brandId = (await storeOf(kept.storeId))?.brandId;
    await db.update(schema.stores).set({ brandId }).where(eq(schema.stores.id, other.storeId));
    await allowCustomerSync(other.storeId);
    await sendCustomers(other, 'db-green-gate', 'epoch-002', [customer('c1', 2, '+919822200001')]);

    const [riya] = await customersOf(kept.storeId);
    const profile = async () => {
      const [row] = await db
        .select()
        .from(schema.customerProfiles)
        .where(eq(schema.customerProfiles.id, riya.profileId));
      return { outlets: row.outletsCount, visits: row.visitCount };
    };
    expect(await profile()).toEqual({ outlets: 2, visits: 4 });

    await admin
      .post(`/api/admin/stores/${other.storeId}/merge`)
      .set(ADMIN_CSRF)
      .send({ target_store_id: kept.storeId })
      .expect(200);
    expect((await customersOf(other.storeId)).map((c) => c.profileId)).toEqual([riya.profileId]);
    expect(await profile()).toEqual({ outlets: 1, visits: 2 });

    await admin.post(`/api/admin/stores/${other.storeId}/restore`).set(ADMIN_CSRF).expect(200);
    expect(await profile()).toEqual({ outlets: 2, visits: 4 });
  });

  it('adds computers while the plan has room', async () => {
    const admin = await adminAgent();
    const kept = await newPos();
    await activatePlan(kept.storeId, 2);
    await seen(kept, new Date());
    const other = await newPos();
    await admin
      .post(`/api/admin/stores/${other.storeId}/merge`)
      .set(ADMIN_CSRF)
      .send({ target_store_id: kept.storeId })
      .expect(200);
    expect((await deviceOf(kept.posId))?.revokedAt).toBeNull();
    expect((await deviceOf(other.posId))?.storeId).toBe(kept.storeId);
  });

  it('checks the stores and who may merge', async () => {
    const support = await adminAgent();
    const sales = await adminAgent('sales');
    const a = await newPos();
    const b = await newPos();
    const merge = (agent: Agent, from: string, to: string) =>
      agent.post(`/api/admin/stores/${from}/merge`).set(ADMIN_CSRF).send({ target_store_id: to });

    expect((await merge(sales, a.storeId, b.storeId)).status).toBe(403);
    await sales.get(`/api/admin/stores/${a.storeId}/duplicates`).expect(200);
    expect(
      (await sales.post(`/api/admin/stores/${a.storeId}/restore`).set(ADMIN_CSRF)).status,
    ).toBe(403);

    const same = await merge(support, a.storeId, a.storeId);
    expect(same.status).toBe(400);
    expect(same.body.error).toBe('same_store');
    const missing = await merge(support, a.storeId, randomUUID());
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('target_store_not_found');

    await db
      .update(schema.stores)
      .set({ status: 'deleted' })
      .where(eq(schema.stores.id, b.storeId));
    const intoDeleted = await merge(support, a.storeId, b.storeId);
    expect(intoDeleted.body.error).toBe('target_store_not_found');
    const fromDeleted = await merge(support, b.storeId, a.storeId);
    expect(fromDeleted.status).toBe(409);
    expect(fromDeleted.body.error).toBe('store_deleted');
  });
});
