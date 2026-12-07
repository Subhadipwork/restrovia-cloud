/** The owner portal's customer book: outlet lists, brands, merge/split, export and erase. */
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import request from 'supertest';
import { CryptoService } from '../src/crypto/crypto.service.js';
import * as schema from '../src/db/schema/index.js';
import {
  createTestApp,
  posCall,
  registerPos,
  resetDatabase,
  testDatabaseUrl,
  type PosIdentity,
} from './helpers.js';

const url = testDatabaseUrl();
let pool: Pool;
let db: NodePgDatabase<typeof schema>;
let app: NestExpressApplication;

const CSRF = { 'X-Restrovia-Owner': '1' };
const PASSWORD = 'tea garden 42';
type Pos = PosIdentity & { storeId: string; posId: string };
type Agent = ReturnType<typeof request.agent>;

beforeAll(async () => {
  ({ pool, db } = await resetDatabase(url));
  process.env.OWNER_AUTH_LIMIT = '1000';
  app = await createTestApp(url);
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

async function signedInOwner(name = 'Asha') {
  const crypto = app.get(CryptoService);
  const [owner] = await db
    .insert(schema.owners)
    .values({
      name,
      email: `owner-${randomUUID().slice(0, 8)}@restrovia.test`,
      passwordHash: await crypto.hashPassword(PASSWORD),
    })
    .returning();
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/owner/auth/login')
    .set(CSRF)
    .send({ email: owner.email, password: PASSWORD })
    .expect(200);
  return { agent, owner };
}

async function cafe(name: string, members: [string, 'owner' | 'manager'][]): Promise<Pos> {
  const pos = await registerPos(app);
  await db.update(schema.stores).set({ name }).where(eq(schema.stores.id, pos.storeId));
  for (const [ownerId, role] of members) {
    await db.insert(schema.storeMembers).values({ storeId: pos.storeId, ownerId, role });
  }
  const [addon] = await db
    .select()
    .from(schema.addons)
    .where(eq(schema.addons.code, 'customer_sync'));
  await db
    .insert(schema.storeAddons)
    .values({ storeId: pos.storeId, addonId: addon.id, status: 'active', source: 'free' });
  return pos;
}

const daysAgo = (n: number) =>
  new Date(Date.now() - n * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);

function customer(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    rev: 1,
    name: 'Riya Sen',
    phone: '+919812345210',
    email: 'riya@example.com',
    is_active: true,
    visit_count: 3,
    total_spend: 900,
    first_visit_at: daysAgo(200),
    last_visit_at: daysAgo(5),
    loyalty_points: 40,
    tags: { coffee: 5, tea: 2, cake: 1, juice: 1 },
    top_items: ['Cold Coffee'],
    ...overrides,
  };
}

let revs = 100;
async function sync(pos: Pos, customers: Record<string, unknown>[]) {
  await posCall(app, pos, 'POST', '/api/pos/customers/sync', {
    db_id: `db-${pos.posId.replace(/-/g, '')}`,
    epoch: 'epoch-one-1',
    customers: customers.map((c) => ({ ...c, rev: ++revs })),
  }).expect(200);
}

const get = (agent: Agent, path: string) => agent.get(path).set(CSRF);
const post = (agent: Agent, path: string, body: object = {}) =>
  agent.post(path).set(CSRF).send(body);

async function storeCustomer(storeId: string, posCustomerId: string) {
  const [row] = await db
    .select()
    .from(schema.storeCustomers)
    .where(
      and(
        eq(schema.storeCustomers.storeId, storeId),
        eq(schema.storeCustomers.posCustomerId, posCustomerId),
      ),
    );
  return row;
}

describe('outlet customer list', () => {
  it('lists, searches, filters and sums one café’s customers', async () => {
    const { agent, owner } = await signedInOwner();
    const pos = await cafe('Chai Point', [[owner.id, 'owner']]);
    await sync(pos, [
      customer('c-riya'),
      customer('c-amit', {
        name: 'Amit Das',
        phone: '+919800011122',
        visit_count: 12,
        total_spend: 9000,
        first_visit_at: daysAgo(10),
        last_visit_at: daysAgo(1),
        loyalty_card: {
          stamps: 4,
          total_stamps: 9,
          rewards_ready: 1,
          rewards_used: 0,
          offers: false,
          source: 'table_page',
          joined_at: daysAgo(10),
          last_stamp_at: daysAgo(1),
        },
      }),
      customer('c-old', {
        name: 'Old Friend',
        phone: '+919800099999',
        visit_count: 6,
        total_spend: 300,
        last_visit_at: daysAgo(120),
      }),
      customer('c-gone', { name: 'Gone Guest', phone: '+919800055555' }),
    ]);
    await sync(pos, [{ id: 'c-gone', removed_on_pos: true }]);
    const base = `/api/owner/stores/${pos.storeId}/customers`;

    const all = await get(agent, base).expect(200);
    expect(all.body.total).toBe(3);
    expect(all.body.data.map((c: { name: string }) => c.name)).toEqual([
      'Amit Das',
      'Riya Sen',
      'Old Friend',
    ]);
    expect(all.body.data[1]).toMatchObject({
      phone: '+919812345210',
      email: 'riya@example.com',
      visit_count: 3,
      total_spend: '900.00',
      tags: ['coffee', 'tea', 'cake'],
      outlets_count: 1,
    });
    expect(all.body.summary).toMatchObject({ customers: 3, new_last_30_days: 1 });
    expect(all.body.summary.new_by_month).toHaveLength(6);
    expect(all.body.sync).toMatchObject({ addon: true });
    expect(all.body.sync.sources).toHaveLength(1);

    expect((await get(agent, `${base}?removed=only`).expect(200)).body.data[0].name).toBe(
      'Gone Guest',
    );
    expect((await get(agent, `${base}?removed=include`).expect(200)).body.total).toBe(4);
    expect((await get(agent, `${base}?q=amit`).expect(200)).body.data[0].name).toBe('Amit Das');
    expect((await get(agent, `${base}?q=99999`).expect(200)).body.data[0].name).toBe('Old Friend');
    expect((await get(agent, `${base}?segment=new`).expect(200)).body.total).toBe(1);
    expect((await get(agent, `${base}?segment=lapsed`).expect(200)).body.data[0].name).toBe(
      'Old Friend',
    );
    expect((await get(agent, `${base}?segment=regulars`).expect(200)).body.data[0].name).toBe(
      'Amit Das',
    );
    expect((await get(agent, `${base}?segment=top`).expect(200)).body.data[0].name).toBe(
      'Amit Das',
    );
    expect((await get(agent, `${base}?sort=name`).expect(200)).body.data[0].name).toBe('Amit Das');
    await get(agent, `${base}?segment=bogus`).expect(400);
    const members = await get(agent, `${base}?loyalty=members`).expect(200);
    expect(members.body.total).toBe(1);
    expect(members.body.data[0]).toMatchObject({
      name: 'Amit Das',
      loyalty_card: { stamps: 4, rewards_ready: 1, source: 'table_page' },
    });
    expect(all.body.data[1].loyalty_card).toBeNull();

    const riya = all.body.data[1];
    const detail = await get(agent, `${base}/${riya.id}`).expect(200);
    expect(detail.body).toMatchObject({ name: 'Riya Sen', top_items: ['Cold Coffee'] });
    expect(detail.body.profile.outlets).toHaveLength(1);
  });

  it('masks phones and emails for managers and keeps export and erase for owners', async () => {
    const { owner } = await signedInOwner();
    const { agent: manager, owner: managerRow } = await signedInOwner('Bina');
    const pos = await cafe('Chai Point', [
      [owner.id, 'owner'],
      [managerRow.id, 'manager'],
    ]);
    await sync(pos, [customer('c-riya')]);
    const base = `/api/owner/stores/${pos.storeId}/customers`;
    const list = await get(manager, base).expect(200);
    expect(list.body.data[0]).toMatchObject({ phone: '98•••••210', email: 'r•••@example.com' });
    const detail = await get(manager, `${base}/${list.body.data[0].id}`).expect(200);
    expect(detail.body.phone).toBe('98•••••210');
    expect(detail.body.profile).toBeNull();
    await get(manager, `/api/owner/stores/${pos.storeId}/customers.csv`).expect(403);
    await post(manager, `${base}/${list.body.data[0].id}/erase`).expect(403);
  });

  it('hides other cafés’ customers', async () => {
    const { owner } = await signedInOwner();
    const { agent: stranger } = await signedInOwner('Stranger');
    const pos = await cafe('Chai Point', [[owner.id, 'owner']]);
    await sync(pos, [customer('c-riya')]);
    await get(stranger, `/api/owner/stores/${pos.storeId}/customers`).expect(404);
  });

  it('exports a CSV and records who did it', async () => {
    const { agent, owner } = await signedInOwner();
    const pos = await cafe('Chai Point', [[owner.id, 'owner']]);
    await sync(pos, [
      customer('c-riya'),
      customer('c-eq', { name: '=HYPERLINK("x")', phone: null }),
    ]);
    const res = await get(agent, `/api/owner/stores/${pos.storeId}/customers.csv`).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const lines = res.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe(
      'Name,Phone,Email,Visits,Total spend (INR),First visit,Last visit,Loyalty points,Stamps,Removed from POS',
    );
    expect(lines).toHaveLength(3);
    expect(res.text).toContain(`"'=HYPERLINK(""x"")"`);
    const audit = await db
      .select()
      .from(schema.customerAuditLog)
      .where(eq(schema.customerAuditLog.storeId, pos.storeId));
    expect(audit).toMatchObject([{ action: 'export', ownerId: owner.id }]);
  });

  it('erases a customer’s personal details but keeps the record', async () => {
    const { agent, owner } = await signedInOwner();
    const pos = await cafe('Chai Point', [[owner.id, 'owner']]);
    await sync(pos, [customer('c-riya')]);
    const row = await storeCustomer(pos.storeId, 'c-riya');
    await post(agent, `/api/owner/stores/${pos.storeId}/customers/${row.id}/erase`).expect(200);
    const erased = await storeCustomer(pos.storeId, 'c-riya');
    expect(erased).toMatchObject({
      name: '',
      phone: null,
      phoneE164: null,
      email: null,
      visitCount: 3,
    });
    expect(erased.erasedAt).toBeInstanceOf(Date);
    expect(erased.profileId).not.toBe(row.profileId);
    await sync(pos, [customer('c-riya', { visit_count: 4 })]);
    expect(await storeCustomer(pos.storeId, 'c-riya')).toMatchObject({ name: '', visitCount: 4 });
    const list = await get(agent, `/api/owner/stores/${pos.storeId}/customers`).expect(200);
    expect(list.body.data[0]).toMatchObject({ name: '', erased: true });
  });
});

describe('brands', () => {
  it('joins two outlets into one customer book and splits them again', async () => {
    const { agent, owner } = await signedInOwner();
    const a = await cafe('Chai Point Salt Lake', [[owner.id, 'owner']]);
    const b = await cafe('Chai Point Park Street', [[owner.id, 'owner']]);
    await sync(a, [customer('c-a', { visit_count: 7, total_spend: 700 })]);
    await sync(b, [
      customer('c-b', { visit_count: 5, total_spend: 500 }),
      customer('c-b2', { name: 'Walk-in', phone: null }),
    ]);

    const before = await get(agent, '/api/owner/brands').expect(200);
    expect(before.body.brands).toHaveLength(2);
    expect(before.body.owned_stores).toHaveLength(2);

    const joined = await post(agent, '/api/owner/brands/join', {
      store_ids: [a.storeId, b.storeId],
    }).expect(200);
    const brandId = joined.body.brand_id;
    const after = await get(agent, '/api/owner/brands').expect(200);
    expect(after.body.brands).toMatchObject([{ id: brandId, customers: 2 }]);
    expect(after.body.brands[0].stores).toHaveLength(2);

    const list = await get(agent, `/api/owner/brands/${brandId}/customers`).expect(200);
    const riya = list.body.data.find((c: { phone: string }) => c.phone === '+919812345210');
    expect(riya).toMatchObject({ outlets_count: 2, visit_count: 12, total_spend: '1200.00' });
    const detail = await get(agent, `/api/owner/brands/${brandId}/customers/${riya.id}`).expect(
      200,
    );
    expect(detail.body.outlets.map((o: { store_name: string }) => o.store_name).sort()).toEqual([
      'Chai Point Park Street',
      'Chai Point Salt Lake',
    ]);

    const csv = await get(agent, `/api/owner/brands/${brandId}/customers.csv`).expect(200);
    expect(csv.text).toContain('Outlets');

    await post(agent, `/api/owner/stores/${b.storeId}/brand/leave`).expect(200);
    const rowA = await storeCustomer(a.storeId, 'c-a');
    const rowB = await storeCustomer(b.storeId, 'c-b');
    expect(rowA.profileId).not.toBe(rowB.profileId);
    await post(agent, `/api/owner/stores/${a.storeId}/brand/leave`).expect(409);
  });

  it('only shows a brand to someone who owns every outlet in it', async () => {
    const { agent, owner } = await signedInOwner();
    const { agent: partner, owner: partnerRow } = await signedInOwner('Partner');
    const a = await cafe('Outlet A', [
      [owner.id, 'owner'],
      [partnerRow.id, 'owner'],
    ]);
    const b = await cafe('Outlet B', [[owner.id, 'owner']]);
    await sync(a, [customer('c-a')]);
    await sync(b, [customer('c-b')]);
    const joined = await post(agent, '/api/owner/brands/join', {
      store_ids: [a.storeId, b.storeId],
    }).expect(200);
    await get(partner, `/api/owner/brands/${joined.body.brand_id}/customers`).expect(404);
    expect((await get(partner, '/api/owner/brands').expect(200)).body.brands).toEqual([]);
    const detail = await get(
      partner,
      `/api/owner/stores/${a.storeId}/customers/${(await storeCustomer(a.storeId, 'c-a')).id}`,
    ).expect(200);
    expect(detail.body.profile).toBeNull();

    const c = await cafe('Outlet C', [[partnerRow.id, 'owner']]);
    await sync(c, [customer('c-c')]);
    await post(partner, '/api/owner/brands/join', { store_ids: [a.storeId, c.storeId] }).expect(
      409,
    );
    await post(agent, '/api/owner/brands/join', { store_ids: [a.storeId, c.storeId] }).expect(404);
  });

  it('merges two profiles and keeps them merged when the POS sends again', async () => {
    const { agent, owner } = await signedInOwner();
    const pos = await cafe('Chai Point', [[owner.id, 'owner']]);
    await sync(pos, [
      customer('c-old-number', { phone: '+919800000001' }),
      customer('c-new-number', { phone: '+919800000002' }),
    ]);
    const brandId = (await get(agent, '/api/owner/brands').expect(200)).body.brands[0].id;
    const first = await storeCustomer(pos.storeId, 'c-old-number');
    const second = await storeCustomer(pos.storeId, 'c-new-number');
    await post(agent, `/api/owner/brands/${brandId}/customers/merge`, {
      into: first.profileId,
      from: [second.profileId],
    }).expect(200);
    await sync(pos, [customer('c-new-number', { phone: '+919800000002', name: 'Riya S' })]);
    expect((await storeCustomer(pos.storeId, 'c-new-number')).profileId).toBe(first.profileId);
    const merged = await get(
      agent,
      `/api/owner/brands/${brandId}/customers/${first.profileId}`,
    ).expect(200);
    expect(merged.body.visit_count).toBe(6);
    expect(merged.body.outlets.every((o: { manually_linked: boolean }) => o.manually_linked)).toBe(
      true,
    );

    await post(agent, `/api/owner/brands/${brandId}/customers/split`, {
      store_customer_id: second.id,
    }).expect(200);
    expect((await storeCustomer(pos.storeId, 'c-new-number')).profileId).not.toBe(first.profileId);
    const audit = await db
      .select({ action: schema.customerAuditLog.action })
      .from(schema.customerAuditLog)
      .where(eq(schema.customerAuditLog.brandId, brandId));
    expect(audit.map((a) => a.action).sort()).toEqual(['merge', 'split']);
  });
});
