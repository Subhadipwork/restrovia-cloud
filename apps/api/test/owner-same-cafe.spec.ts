/** "Is this My Cafe on a new computer?" on the 6-digit code, and the owner invite sent at sign up. */
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import request from 'supertest';
import { CryptoService } from '../src/crypto/crypto.service.js';
import * as schema from '../src/db/schema/index.js';
import { EmailService } from '../src/email/email.service.js';
import {
  createTestApp,
  posCall,
  registerBody,
  resetDatabase,
  testDatabaseUrl,
  type PosIdentity,
} from './helpers.js';

const url = testDatabaseUrl();
let pool: Pool;
let db: NodePgDatabase<typeof schema>;
let app: NestExpressApplication;
let outbox: EmailService['outbox'];

const CSRF = { 'X-Restrovia-Owner': '1' };
const PASSWORD = 'tea garden 42';
const DAY = 86_400_000;

type Pos = PosIdentity & { posId: string; storeId: string };
type Agent = ReturnType<typeof request.agent>;

beforeAll(async () => {
  ({ pool, db } = await resetDatabase(url));
  process.env.OWNER_AUTH_LIMIT = '1000';
  app = await createTestApp(url);
  outbox = app.get(EmailService).outbox;
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

beforeEach(() => {
  outbox.length = 0;
});

const unique = () => randomUUID().slice(0, 8);

/** A new POS and its store; by default every store is the same café, Blue Door Café. */
async function register(business: Record<string, string> = {}): Promise<Pos> {
  const body = registerBody();
  Object.assign(body.business, business);
  const res = await request(app.getHttpServer()).post('/api/pos/register').send(body).expect(200);
  return {
    posHash: body.pos_hash,
    deviceSecret: body.device_secret_hash,
    apiKey: res.body.api_key,
    posId: res.body.pos_id,
    storeId: res.body.store_id,
  };
}

const elsewhere = () =>
  register({
    name: `Café ${unique()}`,
    email: `cafe-${unique()}@example.com`,
    phone: `+91 7${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`,
    address: `Street ${unique()}`,
  });

async function signedIn(email = `owner-${unique()}@restrovia.test`) {
  const crypto = app.get(CryptoService);
  const [owner] = await db
    .insert(schema.owners)
    .values({ name: 'Asha', email, passwordHash: await crypto.hashPassword(PASSWORD) })
    .returning();
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/owner/auth/login')
    .set(CSRF)
    .send({ email: owner.email, password: PASSWORD })
    .expect(200);
  return { owner, agent };
}

async function codeFor(pos: Pos): Promise<string> {
  const res = await posCall(app, pos, 'POST', '/api/pos/pairing-code', {
    revoke_devices: false,
  }).expect(200);
  return res.body.code;
}

const link = (agent: Agent, code: string, answer: Record<string, unknown> = {}) =>
  agent
    .post('/api/owner/stores/link')
    .set(CSRF)
    .send({ code, ...answer });

/** A café the person owns, with its computer last seen `at`. */
async function ownedCafe(agent: Agent, at: Date, details?: Record<string, string>): Promise<Pos> {
  const pos = details ? await register(details) : await register();
  await link(agent, await codeFor(pos), { separate: true }).expect(200);
  await db
    .update(schema.posDevices)
    .set({ lastHeartbeatAt: at })
    .where(eq(schema.posDevices.id, pos.posId));
  return pos;
}

const storeOf = (id: string) => db.query.stores.findFirst({ where: eq(schema.stores.id, id) });
const deviceOf = (id: string) =>
  db.query.posDevices.findFirst({ where: eq(schema.posDevices.id, id) });
const roleIn = async (storeId: string, ownerId: string) =>
  (
    await db
      .select({ role: schema.storeMembers.role, primary: schema.storeMembers.isPrimary })
      .from(schema.storeMembers)
      .where(
        and(eq(schema.storeMembers.storeId, storeId), eq(schema.storeMembers.ownerId, ownerId)),
      )
  )[0] ?? null;

const tokenFrom = (mail: { text: string }) => {
  const match = mail.text.match(/\/join\?token=([\w-]+)/);
  if (!match) throw new Error(`no invite link in: ${mail.text}`);
  return match[1];
};

/** Lets the POS send its owner invite again without waiting a minute. */
const sentLongAgo = (storeId: string) =>
  db
    .update(schema.ownerInvites)
    .set({ sentAt: new Date(Date.now() - 5 * 60_000) })
    .where(eq(schema.ownerInvites.storeId, storeId));

const ownerAccount = async (pos: Pos) =>
  (await posCall(app, pos, 'GET', '/api/pos/email-preferences').expect(200)).body.owner_account;

describe('the 6-digit code', () => {
  it('asks when the café looks like one the person owns, and moves it in on yes', async () => {
    const { owner, agent } = await signedIn();
    const old = await ownedCafe(agent, new Date(Date.now() - 3 * DAY));
    const fresh = await register();
    const code = await codeFor(fresh);

    const asked = await link(agent, code);
    expect(asked.status).toBe(409);
    expect(asked.body).toMatchObject({
      error: 'same_cafe',
      store: { id: fresh.storeId, name: 'Blue Door Café' },
      cafes: [{ store_id: old.storeId, name: 'Blue Door Café', address: 'MG Road' }],
    });
    expect(await roleIn(fresh.storeId, owner.id)).toBeNull();

    const moved = await link(agent, code, { move_into_store_id: old.storeId }).expect(200);
    expect(moved.body).toEqual({
      store_id: old.storeId,
      name: 'Blue Door Café',
      was_manager: false,
      moved_in: true,
    });
    expect(await storeOf(fresh.storeId)).toMatchObject({
      status: 'deleted',
      mergedIntoStoreId: old.storeId,
    });
    // The new computer replaced the old one, offline for days, on the café's one-computer trial.
    expect((await deviceOf(fresh.posId))?.storeId).toBe(old.storeId);
    expect((await deviceOf(old.posId))?.revokedAt).not.toBeNull();

    const [audit] = await db
      .select()
      .from(schema.adminAuditLog)
      .where(
        and(
          eq(schema.adminAuditLog.action, 'store.merged'),
          eq(schema.adminAuditLog.targetId, fresh.storeId),
        ),
      );
    expect(audit.adminId).toBeNull();
    expect(audit.details).toMatchObject({
      store_id: old.storeId,
      via: 'pos_code',
      owner_id: owner.id,
    });
    const events = await db
      .select({ action: schema.ownerSecurityEvents.action })
      .from(schema.ownerSecurityEvents)
      .where(eq(schema.ownerSecurityEvents.ownerId, owner.id));
    expect(events.map((e) => e.action)).toContain('owner.cafe_moved_in');
    expect((await link(agent, code)).status).toBe(400);
  });

  it('links it as another outlet when the person says so', async () => {
    const { owner, agent } = await signedIn();
    await ownedCafe(agent, new Date());
    const second = await register();
    const res = await link(agent, await codeFor(second), { separate: true }).expect(200);
    expect(res.body).toMatchObject({ store_id: second.storeId, moved_in: false });
    expect(await roleIn(second.storeId, owner.id)).toMatchObject({ role: 'owner' });
    expect((await storeOf(second.storeId))?.status).toBe('active');
  });

  it('does not ask for a café with an owner already, or unlike any of theirs', async () => {
    const { agent } = await signedIn();
    await ownedCafe(agent, new Date());
    const owned = await register();
    const other = await signedIn();
    await link(other.agent, await codeFor(owned)).expect(200);
    await link(agent, await codeFor(owned)).expect(200);

    const different = await elsewhere();
    await link(agent, await codeFor(different)).expect(200);
  });

  it('asks about a café with the same name, or the one its data came from', async () => {
    const { agent } = await signedIn();
    const mine = await ownedCafe(agent, new Date(), {
      name: 'Tea Tales',
      email: `tea-${unique()}@example.com`,
      phone: '+91 70000 11111',
      address: 'Lake Road',
    });
    const sameName = await register({
      name: ' tea tales',
      email: `x-${unique()}@example.com`,
      phone: '+91 70000 22222',
      address: 'Park Street',
    });
    expect((await link(agent, await codeFor(sameName))).body.cafes).toEqual([
      expect.objectContaining({ store_id: mine.storeId }),
    ]);

    const restored = await elsewhere();
    await db
      .update(schema.stores)
      .set({ suggestedStoreId: mine.storeId })
      .where(eq(schema.stores.id, restored.storeId));
    expect((await link(agent, await codeFor(restored))).body.cafes).toEqual([
      expect.objectContaining({ store_id: mine.storeId }),
    ]);
  });

  it('refuses a café that is not one of the look-alikes, or has no room, and keeps the code', async () => {
    const { agent } = await signedIn();
    const old = await ownedCafe(agent, new Date());
    const stranger = await register();
    const fresh = await register();
    const code = await codeFor(fresh);

    const wrong = await link(agent, code, { move_into_store_id: stranger.storeId });
    expect(wrong.status).toBe(404);
    expect(wrong.body.error).toBe('cafe_not_found');
    const full = await link(agent, code, { move_into_store_id: old.storeId });
    expect(full.status).toBe(409);
    expect(full.body.error).toBe('device_limit');
    expect((await storeOf(fresh.storeId))?.status).toBe('active');
    expect((await deviceOf(fresh.posId))?.storeId).toBe(fresh.storeId);

    await link(agent, code, { separate: true }).expect(200);
  });
});

describe('the owner invite at sign up', () => {
  it('emails the café, shows on the POS, and makes a new person its primary owner', async () => {
    const email = `cafe-${unique()}@example.com`;
    const pos = await register({ email });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      to: email,
      subject: 'Set up your owner account for Blue Door Café',
    });
    expect(await ownerAccount(pos)).toMatchObject({ status: 'invited', email });

    const token = tokenFrom(outbox[0]);
    const preview = await request(app.getHttpServer())
      .post('/api/owner/invites/preview')
      .set(CSRF)
      .send({ token })
      .expect(200);
    expect(preview.body).toMatchObject({
      store_name: 'Blue Door Café',
      invited_by: null,
      role: 'owner',
      account: 'new',
    });
    const accepted = await request(app.getHttpServer())
      .post('/api/owner/invites/accept-new')
      .set(CSRF)
      .send({ token, name: 'Asha', password: PASSWORD })
      .expect(200);
    const owner = await db.query.owners.findFirst({ where: eq(schema.owners.email, email) });
    expect(accepted.body.store_id).toBe(pos.storeId);
    expect(await roleIn(pos.storeId, owner!.id)).toEqual({ role: 'owner', primary: true });
    expect(await ownerAccount(pos)).toMatchObject({ status: 'active', email: null });

    const again = await posCall(app, pos, 'POST', '/api/pos/owner-invite', {});
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('owner_exists');
  });

  it('sends again from the POS once a minute at most; the old link stops working', async () => {
    const email = `cafe-${unique()}@example.com`;
    const pos = await register({ email });
    const first = tokenFrom(outbox[0]);
    const soon = await posCall(app, pos, 'POST', '/api/pos/owner-invite', {});
    expect(soon.status).toBe(429);
    expect(soon.body.error).toBe('resend_too_soon');

    await sentLongAgo(pos.storeId);
    const sent = await posCall(app, pos, 'POST', '/api/pos/owner-invite', {}).expect(200);
    expect(sent.body).toMatchObject({ status: 'invited', email });
    expect(outbox).toHaveLength(2);
    expect(tokenFrom(outbox[1])).not.toBe(first);
    const stale = await request(app.getHttpServer())
      .post('/api/owner/invites/preview')
      .set(CSRF)
      .send({ token: first });
    expect(stale.body.error).toBe('invite_invalid');
  });

  it('keeps a primary owner who linked the café by code before accepting', async () => {
    const email = `cafe-${unique()}@example.com`;
    const pos = await register({ email });
    const token = tokenFrom(outbox[0]);
    const { owner, agent } = await signedIn(email);
    await link(agent, await codeFor(pos)).expect(200);
    expect(await roleIn(pos.storeId, owner.id)).toEqual({ role: 'owner', primary: true });

    await agent.post('/api/owner/invites/accept').set(CSRF).send({ token }).expect(200);
    expect(await roleIn(pos.storeId, owner.id)).toEqual({ role: 'owner', primary: true });
    // A code made with "revoke" unlinks everyone but the primary owner.
    await posCall(app, pos, 'POST', '/api/pos/pairing-code', { revoke_devices: true }).expect(200);
    expect(await roleIn(pos.storeId, owner.id)).toEqual({ role: 'owner', primary: true });
  });

  it('needs an email, and stays off the Team page', async () => {
    const pos = await register({ email: '' });
    expect(outbox).toHaveLength(0);
    expect(await ownerAccount(pos)).toMatchObject({ status: 'none' });
    const missing = await posCall(app, pos, 'POST', '/api/pos/owner-invite', {});
    expect(missing.status).toBe(400);
    expect(missing.body.error).toBe('store_email_missing');

    // A café whose owner linked it by code keeps the invite open, but Team lists managers' only.
    const invited = await register({ email: `cafe-${unique()}@example.com` });
    const { agent } = await signedIn();
    await link(agent, await codeFor(invited)).expect(200);
    const team = await agent.get(`/api/owner/stores/${invited.storeId}/team`).expect(200);
    expect(team.body.invites).toEqual([]);
  });

  it('asks an owner of a look-alike café whether to move it in when they accept', async () => {
    const email = `asha-${unique()}@example.com`;
    const { owner, agent } = await signedIn(email);
    const old = await ownedCafe(agent, new Date(Date.now() - 3 * DAY), { email });
    outbox.length = 0;
    const fresh = await register({ email });
    const token = tokenFrom(outbox[0]);

    const asked = await agent.post('/api/owner/invites/accept').set(CSRF).send({ token });
    expect(asked.status).toBe(409);
    expect(asked.body).toMatchObject({
      error: 'same_cafe',
      cafes: [expect.objectContaining({ store_id: old.storeId })],
    });
    const moved = await agent
      .post('/api/owner/invites/accept')
      .set(CSRF)
      .send({ token, move_into_store_id: old.storeId })
      .expect(200);
    expect(moved.body).toEqual({ store_id: old.storeId, moved_in: true });
    expect(await storeOf(fresh.storeId)).toMatchObject({
      status: 'deleted',
      mergedIntoStoreId: old.storeId,
    });
    expect((await deviceOf(fresh.posId))?.storeId).toBe(old.storeId);
    expect(await roleIn(fresh.storeId, owner.id)).toBeNull();
  });
});
