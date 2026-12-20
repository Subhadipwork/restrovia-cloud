/** Owner portal Table QR: the snapshot the POS sends, who can see it, and changes sent back. */
import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import request from 'supertest';
import { CryptoService } from '../src/crypto/crypto.service.js';
import * as schema from '../src/db/schema/index.js';
import {
  createTestApp,
  eventsBody,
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
const LINK = 'https://maple-ab12.order.restrovia.shop/t/AbCdEfGhIjKlMnOpQrStUv';

type Pos = PosIdentity & { storeId: string };

beforeAll(async () => {
  ({ pool, db } = await resetDatabase(url));
  process.env.OWNER_AUTH_LIMIT = '1000';
  app = await createTestApp(url);
  await app.listen(0);
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

async function ownerOf(storeId: string, role: 'owner' | 'manager' = 'owner') {
  const crypto = app.get(CryptoService);
  const [owner] = await db
    .insert(schema.owners)
    .values({
      name: 'Asha',
      email: `owner-${randomUUID().slice(0, 8)}@restrovia.test`,
      passwordHash: await crypto.hashPassword(PASSWORD),
    })
    .returning();
  await db.insert(schema.storeMembers).values({ storeId, ownerId: owner.id, role });
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/owner/auth/login')
    .set(CSRF)
    .send({ email: owner.email, password: PASSWORD })
    .expect(200);
  return agent;
}

async function allowTableQr(storeId: string, code = 'table_qr') {
  const [addon] = await db.select().from(schema.addons).where(eq(schema.addons.code, code));
  await db
    .insert(schema.storeAddons)
    .values({ storeId, addonId: addon.id, status: 'active', source: 'free' });
}

function snapshot(generatedAt = new Date(), overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    generated_at: generatedAt.toISOString(),
    hash: createHash('sha256').update(randomUUID()).digest('hex'),
    store_name: 'Maple Cafe',
    gateway: { connection: 'connected', ordering: 'accepting', domain: 'maple-ab12.order.restrovia.shop' },
    tables: [
      { id: 't1', number: 'T1', floor: 'Ground', capacity: 4 },
      { id: 't2', number: 'T2', floor: 'Roof', capacity: 2 },
    ],
    codes: [
      {
        id: 'c-t1',
        kind: 'table',
        table_id: 't1',
        label: 'T1',
        enabled: true,
        link: LINK,
        created_at: '2026-12-01 10:00:00',
        rotated_at: null,
      },
      {
        id: 'c-t2',
        kind: 'table',
        table_id: 't2',
        label: 'T2',
        enabled: false,
        link: null,
        created_at: '2026-12-01 10:00:00',
        rotated_at: null,
      },
    ],
    design: { header: '', footer: '{table_name}', accent: '' },
    ...overrides,
  };
}

async function send(pos: Pos, payload: unknown) {
  const res = await posCall(
    app,
    pos,
    'POST',
    '/api/pos/events',
    eventsBody(pos, [
      { id: randomUUID(), type: 'table_qr.snapshot', entity_type: 'table_qr', entity_id: 'store', payload },
    ]),
  ).expect(200);
  return res.body as { accepted: number; rejected: number };
}

async function takeCommand(pos: Pos) {
  const res = await posCall(app, pos, 'GET', '/api/pos/commands?limit=5').expect(200);
  return res.body.commands[0] as { id: string; type: string; payload: Record<string, unknown> };
}

async function answer(pos: Pos, commandId: string, ok: boolean) {
  await posCall(app, pos, 'POST', `/api/pos/commands/${commandId}/result`, {
    version: 1,
    correlation_id: commandId,
    ok,
    result: ok ? { applied: 1, refused: [] } : undefined,
    error: ok ? undefined : 'Table QR is not in this café’s plan',
    completed_at: new Date().toISOString(),
  }).expect(200);
}

async function answerWith(pos: Pos, commandId: string, result: Record<string, unknown>) {
  await posCall(app, pos, 'POST', `/api/pos/commands/${commandId}/result`, {
    version: 1,
    correlation_id: commandId,
    ok: true,
    result,
    completed_at: new Date().toISOString(),
  }).expect(200);
}

const ORDERING = {
  mode: 'order',
  pay_note: 'Pay at the counter',
  call_waiter: true,
  request_bill: true,
  counter_ordering: false,
  ask_name: false,
  ask_phone: false,
};

describe('Table QR snapshot from the POS', () => {
  it('keeps the newest snapshot with links encrypted, never in sync_events', async () => {
    const pos = (await registerPos(app)) as Pos;
    expect(await send(pos, snapshot())).toMatchObject({ accepted: 1, rejected: 0 });

    const [row] = await db
      .select()
      .from(schema.tableQrSnapshots)
      .where(eq(schema.tableQrSnapshots.storeId, pos.storeId));
    expect(row.codes.map((c) => c.id)).toEqual(['c-t1', 'c-t2']);
    expect(JSON.stringify(row.codes)).not.toContain(LINK);
    expect(row.linksEnc.toString('utf8')).not.toContain(LINK);
    const [event] = await db
      .select()
      .from(schema.syncEvents)
      .where(and(eq(schema.syncEvents.storeId, pos.storeId), eq(schema.syncEvents.type, 'table_qr.snapshot')));
    expect(event.payload).toBeNull();

    const older = snapshot(new Date(Date.now() - 60_000), { store_name: 'Old name' });
    await send(pos, older);
    const [kept] = await db
      .select()
      .from(schema.tableQrSnapshots)
      .where(eq(schema.tableQrSnapshots.storeId, pos.storeId));
    expect(kept.storeName).toBe('Maple Cafe');
  });

  it('rejects an unusable snapshot without failing the batch', async () => {
    const pos = (await registerPos(app)) as Pos;
    expect(await send(pos, { version: 1, tables: 'nope' })).toMatchObject({
      accepted: 1,
      rejected: 1,
    });
  });
});

describe('Outlet → Table QR in the owner portal', () => {
  it('shows tables and codes with links to members, and nothing before a sync', async () => {
    const pos = (await registerPos(app)) as Pos;
    const owner = await ownerOf(pos.storeId);
    const empty = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(empty.body).toMatchObject({ synced: false, addon: false });

    await send(pos, snapshot());
    const manager = await ownerOf(pos.storeId, 'manager');
    const res = await manager.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body).toMatchObject({
      synced: true,
      store_name: 'Maple Cafe',
      gateway: { connection: 'connected' },
      tables: [{ id: 't1' }, { id: 't2' }],
    });
    expect(res.body.codes[0]).toMatchObject({ id: 'c-t1', link: LINK, replacing: false });
    expect(res.body.codes[1]).toMatchObject({ id: 'c-t2', link: null });

    const stranger = await ownerOf((await registerPos(app)).storeId);
    await stranger.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(404);
  });

  it('queues changes for the POS only with the add-on, and shows them until answered', async () => {
    const pos = (await registerPos(app)) as Pos;
    await send(pos, snapshot());
    const owner = await ownerOf(pos.storeId);
    const body = { actions: [{ type: 'replace', target: 'c-t1' }] };

    const locked = await owner
      .post(`/api/owner/stores/${pos.storeId}/table-qr/changes`)
      .set(CSRF)
      .send(body)
      .expect(403);
    expect(locked.body).toMatchObject({ error: 'addon_required', addon: 'table_qr' });

    await allowTableQr(pos.storeId);
    const queued = await owner
      .post(`/api/owner/stores/${pos.storeId}/table-qr/changes`)
      .set(CSRF)
      .send(body)
      .expect(201);
    expect(queued.body).toMatchObject({ status: 'waiting' });

    const waiting = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(waiting.body.codes[0]).toMatchObject({ id: 'c-t1', replacing: true });
    expect(waiting.body.changes[0]).toMatchObject({
      change_id: queued.body.change_id,
      status: 'waiting',
      actions: 1,
    });

    const command = await takeCommand(pos);
    expect(command).toMatchObject({
      type: 'table_qr.apply',
      payload: { change_id: queued.body.change_id, actions: body.actions },
    });
    const [stored] = await db
      .select()
      .from(schema.commands)
      .where(eq(schema.commands.id, command.id));
    expect(stored.expiresAt.getTime() - Date.now()).toBeGreaterThan(5 * 86_400_000);

    await answer(pos, command.id, true);
    const done = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(done.body.changes[0]).toMatchObject({ status: 'applied' });
    expect(done.body.codes[0]).toMatchObject({ replacing: false });
  });

  it('refuses unknown codes, and lets only owners replace all or change the design', async () => {
    const pos = (await registerPos(app)) as Pos;
    await allowTableQr(pos.storeId);
    await send(pos, snapshot());
    const manager = await ownerOf(pos.storeId, 'manager');
    const post = (agent: ReturnType<typeof request.agent>, actions: unknown[]) =>
      agent.post(`/api/owner/stores/${pos.storeId}/table-qr/changes`).set(CSRF).send({ actions });

    await post(manager, [{ type: 'enable', code_id: 'missing', enabled: true }]).expect(404);
    await post(manager, [{ type: 'replace', target: 'all' }]).expect(403);
    await post(manager, [{ type: 'design', design: { header: 'Hi' } }]).expect(403);
    await post(manager, [{ type: 'enable', code_id: 'c-t2', enabled: true }]).expect(201);
    await post(manager, [{ type: 'drop' }]).expect(400);

    const owner = await ownerOf(pos.storeId);
    await post(owner, [{ type: 'replace', target: 'all' }]).expect(201);
  });

  it('shows the table page from the POS and lets only owners change it', async () => {
    const pos = (await registerPos(app)) as Pos;
    await allowTableQr(pos.storeId);
    const page = { enabled: true, title: 'Maple', buttons: ['order', 'wifi'], fssai: '12345678901234' };
    await send(pos, snapshot(new Date(), { page }));
    const manager = await ownerOf(pos.storeId, 'manager');
    const res = await manager.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body.page).toMatchObject(page);

    const action = [{ type: 'page', page: { ...page, title: 'Maple Cafe' } }];
    await manager
      .post(`/api/owner/stores/${pos.storeId}/table-qr/changes`)
      .set(CSRF)
      .send({ actions: action })
      .expect(403);
    const owner = await ownerOf(pos.storeId);
    await owner
      .post(`/api/owner/stores/${pos.storeId}/table-qr/changes`)
      .set(CSRF)
      .send({ actions: action })
      .expect(201);
    const command = await takeCommand(pos);
    expect(command.payload).toMatchObject({ actions: action });
  });

  it('accepts a snapshot from an older POS without a table page', async () => {
    const pos = (await registerPos(app)) as Pos;
    expect(await send(pos, snapshot())).toMatchObject({ accepted: 1, rejected: 0 });
    const owner = await ownerOf(pos.storeId);
    const res = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body.page).toBeNull();
  });

  it('lets owners and managers set up tables, showing them waiting and then refused', async () => {
    const pos = (await registerPos(app)) as Pos;
    await allowTableQr(pos.storeId);
    const removed = { id: 't9', number: 'T9', floor: 'Roof', capacity: 2, active: false };
    await send(pos, snapshot(new Date(), { tables: [...snapshot().tables, removed] }));
    const manager = await ownerOf(pos.storeId, 'manager');
    const post = (actions: unknown[]) =>
      manager.post(`/api/owner/stores/${pos.storeId}/table-qr/changes`).set(CSRF).send({ actions });

    const listed = await manager.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(listed.body.tables.map((t: { active: boolean }) => t.active)).toEqual([true, true, false]);

    const create = { type: 'table.create', table_id: 'tbl-0000abcd', number: 'T3', floor: 'Ground', capacity: 4 };
    const actions = [
      create,
      { type: 'table.update', table_id: 't1', number: 'T10', capacity: 6 },
      { type: 'table.remove', table_id: 't2' },
      { type: 'table.restore', table_id: 't9' },
      { type: 'floor.rename', from: 'Roof', to: 'Terrace' },
    ];
    await post(actions).expect(201);

    expect((await post([{ ...create, number: 'T1' }]).expect(409)).body).toMatchObject({
      error: 'table_exists',
    });
    expect((await post([{ ...create, number: 'T9' }]).expect(409)).body).toMatchObject({
      error: 'table_removed',
    });
    await post([create, { ...create, table_id: 'tbl-0000abce' }]).expect(409);
    await post([{ ...create, table_id: 'T3' }]).expect(400);
    await post([{ ...create, capacity: 0 }]).expect(400);
    expect(
      (await post([{ type: 'table.remove', table_id: 'missing' }]).expect(404)).body,
    ).toMatchObject({ error: 'table_not_found' });

    const waiting = await manager.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(waiting.body.waiting).toEqual(actions);

    const command = await takeCommand(pos);
    expect(command.payload).toMatchObject({ actions });
    await answerWith(pos, command.id, {
      applied: 4,
      refused: [{ action: 2, error: 'Table T2 has an open order' }],
    });
    const done = await manager.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(done.body.waiting).toEqual([]);
    expect(done.body.changes[0]).toMatchObject({
      status: 'applied',
      refused: [{ action: { type: 'table.remove', table_id: 't2' }, error: 'Table T2 has an open order' }],
    });
  });

  it('shows the ordering page and rules, and lets only owners change them', async () => {
    const pos = (await registerPos(app)) as Pos;
    await allowTableQr(pos.storeId);
    const rules = { only_tables_in_use: true };
    await send(pos, snapshot(new Date(), { ordering: ORDERING, rules }));
    const manager = await ownerOf(pos.storeId, 'manager');
    const res = await manager.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body).toMatchObject({ ordering: ORDERING, rules });

    const post = (agent: ReturnType<typeof request.agent>, actions: unknown[]) =>
      agent.post(`/api/owner/stores/${pos.storeId}/table-qr/changes`).set(CSRF).send({ actions });
    const change = [
      { type: 'ordering', ordering: { mode: 'menu_only', call_waiter: false } },
      { type: 'rules', only_tables_in_use: false },
    ];
    await post(manager, change.slice(0, 1)).expect(403);
    await post(manager, change.slice(1)).expect(403);
    await post(manager, [{ type: 'connect' }]).expect(201);
    const connecting = await manager.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(connecting.body.waiting).toEqual([{ type: 'connect' }]);
    const owner = await ownerOf(pos.storeId);
    await post(owner, [{ type: 'ordering', ordering: { mode: 'takeaway' } }]).expect(400);
    await post(owner, change).expect(201);
  });

  it('keeps the stored ordering page when a later snapshot leaves it out', async () => {
    const pos = (await registerPos(app)) as Pos;
    const rules = { only_tables_in_use: false };
    await send(pos, snapshot(new Date(Date.now() - 60_000), { ordering: ORDERING, rules }));
    await send(pos, snapshot());
    const owner = await ownerOf(pos.storeId);
    const res = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body).toMatchObject({ ordering: ORDERING, rules });
  });

  it('keeps a snapshot whose ordering page it cannot read', async () => {
    const pos = (await registerPos(app)) as Pos;
    expect(
      await send(pos, snapshot(new Date(), { ordering: { mode: 'party' }, rules: { only_tables_in_use: 'x' } })),
    ).toMatchObject({ accepted: 1, rejected: 0 });
    const owner = await ownerOf(pos.storeId);
    const res = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body).toMatchObject({ synced: true, ordering: null, rules: null });
  });

  it('shows the loyalty card and lets only owners with the add-on change it', async () => {
    const pos = (await registerPos(app)) as Pos;
    await allowTableQr(pos.storeId);
    const programme = {
      enabled: true,
      name: 'Maple Rewards',
      colour: '#c2410c',
      min_bill: 200,
      one_per_day: true,
      expiry_days: 60,
      tiers: [
        { stamps: 5, reward: 'Free coffee', amount: 120 },
        { stamps: 10, reward: 'Free dessert', amount: 200 },
      ],
    };
    const loyalty = { allowed: false, programme, members: 12, rewards_ready: 3 };
    await send(pos, snapshot(new Date(), { loyalty }));
    const owner = await ownerOf(pos.storeId);
    let res = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body).toMatchObject({ loyalty, loyalty_addon: false, games_addon: false });

    const post = (agent: ReturnType<typeof request.agent>, actions: unknown[]) =>
      agent.post(`/api/owner/stores/${pos.storeId}/table-qr/changes`).set(CSRF).send({ actions });
    const change = [{ type: 'loyalty', programme }];
    res = await post(owner, change).expect(403);
    expect(res.body).toMatchObject({ error: 'addon_required', addon: 'loyalty_card' });
    await allowTableQr(pos.storeId, 'loyalty_card');
    await post(await ownerOf(pos.storeId, 'manager'), change).expect(403);
    const unordered = { ...programme, tiers: [...programme.tiers].reverse() };
    await post(owner, [{ type: 'loyalty', programme: unordered }]).expect(400);
    await post(owner, [{ type: 'loyalty', programme: { ...programme, tiers: [] } }]).expect(400);
    await post(owner, change).expect(201);
    const command = await takeCommand(pos);
    expect(command.payload.actions).toEqual([
      { type: 'loyalty', programme: { ...programme, receipt_qr: true } },
    ]);
    res = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body.loyalty_addon).toBe(true);
  });

  it('keeps a snapshot whose loyalty card it cannot read', async () => {
    const pos = (await registerPos(app)) as Pos;
    await send(pos, snapshot(new Date(), { loyalty: { allowed: true, programme: { name: 1 } } }));
    const owner = await ownerOf(pos.storeId);
    const res = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body).toMatchObject({ synced: true, loyalty: null });
  });

  it('shows Location check and lets only owners change it', async () => {
    const pos = (await registerPos(app)) as Pos;
    await allowTableQr(pos.storeId);
    const location = {
      enabled: true,
      lat: 22.552672,
      lng: 88.352885,
      radius_m: 300,
      unsure: 'staff',
    };
    const gateway = { connection: 'connected', ordering: 'on', domain: null, location_check: true };
    await send(pos, snapshot(new Date(), { location, gateway }));
    const owner = await ownerOf(pos.storeId);
    let res = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body).toMatchObject({ location, gateway: { location_check: true } });

    const post = (agent: ReturnType<typeof request.agent>, actions: unknown[]) =>
      agent.post(`/api/owner/stores/${pos.storeId}/table-qr/changes`).set(CSRF).send({ actions });
    const change = [
      { type: 'location', location: { ...location, radius_m: 500, unsure: 'refuse' } },
    ];
    await post(await ownerOf(pos.storeId, 'manager'), change).expect(403);
    for (const bad of [
      { ...location, radius_m: 250 },
      { ...location, unsure: 'maybe' },
      { ...location, lat: null, lng: null },
      { ...location, lng: null },
      { ...location, lat: 91 },
    ]) {
      await post(owner, [{ type: 'location', location: bad }]).expect(400);
    }
    await post(owner, change).expect(201);
    expect((await takeCommand(pos)).payload.actions).toEqual(change);
    const off = { ...location, enabled: false, lat: null, lng: null };
    await post(owner, [{ type: 'location', location: off }]).expect(201);

    await send(pos, snapshot(new Date(Date.now() + 60_000)));
    res = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body.location).toEqual(location);
  });

  it('keeps a snapshot whose Location check it cannot read', async () => {
    const pos = (await registerPos(app)) as Pos;
    await send(pos, snapshot(new Date(), { location: { enabled: true, lat: null, lng: null } }));
    const owner = await ownerOf(pos.storeId);
    const res = await owner.get(`/api/owner/stores/${pos.storeId}/table-qr`).expect(200);
    expect(res.body).toMatchObject({ synced: true, location: null });
  });

  it('refuses changes before the POS has sent Table QR', async () => {
    const pos = (await registerPos(app)) as Pos;
    await allowTableQr(pos.storeId);
    const owner = await ownerOf(pos.storeId);
    const res = await owner
      .post(`/api/owner/stores/${pos.storeId}/table-qr/changes`)
      .set(CSRF)
      .send({ actions: [{ type: 'replace', target: 'all' }] })
      .expect(404);
    expect(res.body).toMatchObject({ error: 'table_qr_not_synced' });
  });
});
