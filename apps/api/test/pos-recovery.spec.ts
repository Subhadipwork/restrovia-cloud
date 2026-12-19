/** Signing in on a reinstalled POS to move it back into its café (`/api/pos/recover`). */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { and, eq, inArray } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import request from 'supertest';
import { CryptoService } from '../src/crypto/crypto.service.js';
import { currentStep, totpCode } from '../src/crypto/totp.js';
import * as schema from '../src/db/schema/index.js';
import { EmailService } from '../src/email/email.service.js';
import { createTestApp, posCall, registerPos, resetDatabase, testDatabaseUrl } from './helpers.js';

const url = testDatabaseUrl();
const storageDir = mkdtempSync(path.join(tmpdir(), 'pos-recovery-'));
process.env.BACKUP_STORAGE_DIR = storageDir;
let pool: Pool;
let db: NodePgDatabase<typeof schema>;
let app: NestExpressApplication;
let outbox: EmailService['outbox'];

const OWNER_CSRF = { 'X-Restrovia-Owner': '1' };
const PASSWORD = 'tea garden 42';
const DAY = 86_400_000;

type Pos = Awaited<ReturnType<typeof registerPos>>;

const computer = () => createHash('sha256').update(`machine:${randomUUID()}`).digest('hex');

beforeAll(async () => {
  ({ pool, db } = await resetDatabase(url));
  process.env.OWNER_AUTH_LIMIT = '1000';
  app = await createTestApp(url);
  outbox = app.get(EmailService).outbox;
  await db.insert(schema.plans).values([
    { code: 'outlet_yearly', name: 'Outlet yearly', price: '9999.00', interval: 'year' },
    { code: 'two_pc', name: 'Two computers', price: '14999.00', interval: 'year', maxDevices: 2 },
  ]);
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
  rmSync(storageDir, { recursive: true, force: true });
});

const storeOf = (id: string) => db.query.stores.findFirst({ where: eq(schema.stores.id, id) });
const deviceOf = (id: string) =>
  db.query.posDevices.findFirst({ where: eq(schema.posDevices.id, id) });

async function activatePlan(storeId: string, code = 'outlet_yearly') {
  const [plan] = await db.select().from(schema.plans).where(eq(schema.plans.code, code));
  await db
    .update(schema.subscriptions)
    .set({ status: 'cancelled' })
    .where(eq(schema.subscriptions.storeId, storeId));
  const end = new Date(Date.now() + 300 * DAY);
  await db.insert(schema.subscriptions).values({
    storeId,
    planId: plan.id,
    status: 'active',
    currentPeriodStart: new Date(),
    currentPeriodEnd: end,
  });
  return end;
}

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
  return owner;
}

/** A second computer of the same store. */
async function sameStorePos(of: Pos) {
  const pos = await registerPos(app);
  await db
    .update(schema.posDevices)
    .set({ storeId: of.storeId })
    .where(eq(schema.posDevices.id, pos.posId));
  return { ...pos, storeId: of.storeId };
}

const signIn = (pos: Pos, email: string, password = PASSWORD) =>
  posCall(app, pos, 'POST', '/api/pos/recover/sign-in', { email, password });

const recover = (pos: Pos, body: Record<string, unknown>) =>
  posCall(app, pos, 'POST', '/api/pos/recover', {
    mode: 'replace',
    machine_id_hash: computer(),
    ...body,
  });

const lastCode = (to: string) => {
  const mail = [...outbox].reverse().find((m) => m.to === to && /sign-in code/.test(m.subject));
  return mail?.subject.slice(0, 6) ?? null;
};

async function uploadBackup(pos: Pos) {
  const [addon] = await db
    .select()
    .from(schema.addons)
    .where(eq(schema.addons.code, 'cloud_backup'));
  await db
    .insert(schema.storeAddons)
    .values({ storeId: pos.storeId, addonId: addon.id, status: 'active', source: 'free' })
    .onConflictDoNothing();
  const file = randomBytes(200);
  const start = await posCall(app, pos, 'POST', '/api/pos/backups', {
    run_id: randomUUID(),
    kind: 'automatic',
    payload_version: 'sqlite-full-v1',
    installation_id: randomUUID(),
    file_name: 'my_cafe_backup.db',
    byte_count: file.length,
    sha256: createHash('sha256').update(file).digest('hex'),
    schema_version: 140,
    app_version: '3.17.2',
    backup_created_at: new Date().toISOString(),
  }).expect(200);
  // One part: the file is under the part size. Parts are signed binary PUTs.
  const { createHmac } = await import('node:crypto');
  const route = `/api/pos/backups/${start.body.id}/parts/0`;
  const timestamp = new Date().toISOString();
  const nonce = randomUUID();
  const bodyHash = createHash('sha256').update(file).digest('hex');
  const signature = createHmac('sha256', pos.apiKey)
    .update(['PUT', route, timestamp, nonce, bodyHash].join('\n'))
    .digest('hex');
  await request(app.getHttpServer())
    .put(route)
    .set('Content-Type', 'application/octet-stream')
    .set('Authorization', `Bearer ${pos.apiKey}`)
    .set('X-Flo-POS-Hash', pos.posHash)
    .set('X-Flo-Timestamp', timestamp)
    .set('X-Flo-Nonce', nonce)
    .set('X-Flo-Body-SHA256', bodyHash)
    .set('X-Flo-Signature', `sha256=${signature}`)
    .send(file)
    .expect(200);
  await posCall(app, pos, 'POST', `/api/pos/backups/${start.body.id}/complete`).expect(200);
  return start.body.id as string;
}

describe('owner sign-in on a reinstalled POS', () => {
  it('moves the new install into the café, replacing the old computer and keeping everything', async () => {
    const old = await registerPos(app);
    const end = await activatePlan(old.storeId);
    const owner = await ownerOf(old.storeId);
    const backupId = await uploadBackup(old);
    const other = await registerPos(app);
    await ownerOf(other.storeId);

    const fresh = await registerPos(app);
    const res = await signIn(fresh, owner.email).expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.cafes).toHaveLength(1);
    expect(res.body.cafes[0]).toMatchObject({
      store_id: old.storeId,
      name: 'Blue Door Café',
      backups: 1,
      licence: { status: 'active', plan_name: 'Outlet yearly' },
      computers: [{ id: old.posId, name: 'CAFE-PC', platform: 'win32' }],
    });

    // A formatted Windows PC has a new machine id: the old computer is chosen by the owner.
    const moved = await recover(fresh, { ticket: res.body.ticket, store_id: old.storeId }).expect(
      200,
    );
    expect(moved.body).toMatchObject({
      store_id: old.storeId,
      retired_device_id: old.posId,
      removed_store_id: fresh.storeId,
    });
    expect((await deviceOf(fresh.posId))?.storeId).toBe(old.storeId);
    expect((await deviceOf(old.posId))?.revokedAt).not.toBeNull();
    expect((await storeOf(fresh.storeId))?.status).toBe('deleted');
    const [sub] = await db
      .select()
      .from(schema.subscriptions)
      .where(
        and(
          eq(schema.subscriptions.storeId, old.storeId),
          eq(schema.subscriptions.status, 'active'),
        ),
      );
    expect(sub.currentPeriodEnd?.getTime()).toBe(end.getTime());

    // The café's cloud backups are now this POS's to restore.
    const list = await posCall(app, fresh, 'GET', '/api/pos/backups').expect(200);
    expect(list.body.backups.map((b: { id: string }) => b.id)).toEqual([backupId]);

    const audit = await db
      .select()
      .from(schema.adminAuditLog)
      .where(eq(schema.adminAuditLog.action, 'store.pos_recovered'));
    expect(audit.some((a) => a.targetId === old.storeId)).toBe(true);
    const events = await db
      .select()
      .from(schema.ownerSecurityEvents)
      .where(eq(schema.ownerSecurityEvents.ownerId, owner.id));
    expect(events.map((e) => e.action)).toContain('owner.pos_recovered');
    expect(outbox.some((m) => m.to === owner.email && /was connected/.test(m.subject))).toBe(true);

    // Asking again, as after a dropped connection, answers the same café.
    await recover(fresh, { ticket: res.body.ticket, store_id: old.storeId })
      .expect(200)
      .expect((r) => expect(r.body.store_id).toBe(old.storeId));
  });

  it('refuses a wrong password, managers and cafés outside the ticket', async () => {
    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    const managed = await registerPos(app);
    const manager = await ownerOf(managed.storeId, 'manager');
    const fresh = await registerPos(app);

    await signIn(fresh, owner.email, 'wrong password').expect(401);
    const asManager = await signIn(fresh, manager.email).expect(200);
    expect(asManager.body.cafes).toEqual([]);
    await recover(fresh, { ticket: asManager.body.ticket, store_id: managed.storeId }).expect(404);

    const ok = await signIn(fresh, owner.email).expect(200);
    await recover(fresh, { ticket: ok.body.ticket, store_id: managed.storeId }).expect(404);
  });

  it('binds the answer to the POS that signed in', async () => {
    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    const fresh = await registerPos(app);
    const thief = await registerPos(app);
    const res = await signIn(fresh, owner.email).expect(200);
    await recover(thief, { ticket: res.body.ticket, store_id: cafe.storeId })
      .expect(401)
      .expect((r) => expect(r.body.error).toBe('ticket_expired'));
    await recover(fresh, { ticket: 'not-a-ticket', store_id: cafe.storeId }).expect(401);
  });

  it('asks which computer to replace when the café has two, and can add one when the plan allows', async () => {
    const first = await registerPos(app);
    await activatePlan(first.storeId, 'two_pc');
    const second = await sameStorePos(first);
    const owner = await ownerOf(first.storeId);

    const fresh = await registerPos(app);
    const res = await signIn(fresh, owner.email).expect(200);
    await recover(fresh, { ticket: res.body.ticket, store_id: first.storeId })
      .expect(400)
      .expect((r) => expect(r.body.error).toBe('choose_computer'));
    await recover(fresh, {
      ticket: res.body.ticket,
      store_id: first.storeId,
      replace_device_id: second.posId,
    })
      .expect(200)
      .expect((r) => expect(r.body.retired_device_id).toBe(second.posId));
    expect((await deviceOf(first.posId))?.revokedAt).toBeNull();

    // A trial café runs one computer, so adding one more is refused.
    const trial = await registerPos(app);
    const trialOwner = await ownerOf(trial.storeId);
    const extra = await registerPos(app);
    const signed = await signIn(extra, trialOwner.email).expect(200);
    await recover(extra, { ticket: signed.body.ticket, store_id: trial.storeId, mode: 'add' })
      .expect(409)
      .expect((r) => expect(r.body.error).toBe('device_limit'));
  });
});

describe('emailed sign-in code', () => {
  it('sends a code only to known addresses but answers the same', async () => {
    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    const fresh = await registerPos(app);
    const before = outbox.length;

    const unknown = `nobody-${randomUUID().slice(0, 8)}@restrovia.test`;
    await posCall(app, fresh, 'POST', '/api/pos/recover/email-code', { email: unknown })
      .expect(200)
      .expect((r) => expect(r.body).toEqual({ sent: true }));
    expect(outbox.length).toBe(before);

    await posCall(app, fresh, 'POST', '/api/pos/recover/email-code', { email: owner.email }).expect(
      200,
    );
    const code = lastCode(owner.email);
    expect(code).toMatch(/^\d{6}$/);

    const res = await posCall(app, fresh, 'POST', '/api/pos/recover/email-sign-in', {
      email: owner.email,
      code,
    }).expect(200);
    expect(res.body.cafes.map((c: { store_id: string }) => c.store_id)).toEqual([cafe.storeId]);
    // A code works once.
    await posCall(app, fresh, 'POST', '/api/pos/recover/email-sign-in', {
      email: owner.email,
      code,
    }).expect(401);
  });

  it('stops a code after five wrong tries, and only its own POS can use it', async () => {
    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    const fresh = await registerPos(app);
    const other = await registerPos(app);
    await posCall(app, fresh, 'POST', '/api/pos/recover/email-code', { email: owner.email }).expect(
      200,
    );
    const code = lastCode(owner.email)!;
    const wrong = code === '000000' ? '111111' : '000000';

    await posCall(app, other, 'POST', '/api/pos/recover/email-sign-in', {
      email: owner.email,
      code,
    }).expect(401);
    for (let i = 0; i < 5; i++) {
      await posCall(app, fresh, 'POST', '/api/pos/recover/email-sign-in', {
        email: owner.email,
        code: wrong,
      }).expect(401);
    }
    await posCall(app, fresh, 'POST', '/api/pos/recover/email-sign-in', {
      email: owner.email,
      code,
    }).expect(401);
  });

  it('lets a café with a confirmed email and no owner account recover', async () => {
    const email = `cafe-${randomUUID().slice(0, 8)}@restrovia.test`;
    const cafe = await registerPos(app);
    await db.update(schema.stores).set({ email }).where(eq(schema.stores.id, cafe.storeId));
    const unconfirmed = await registerPos(app);
    await db.update(schema.stores).set({ email }).where(eq(schema.stores.id, unconfirmed.storeId));
    await db
      .insert(schema.storeEmailVerifications)
      .values({ storeId: cafe.storeId, verifiedAddress: email, verifiedAt: new Date() });

    const fresh = await registerPos(app);
    await posCall(app, fresh, 'POST', '/api/pos/recover/email-code', { email }).expect(200);
    const res = await posCall(app, fresh, 'POST', '/api/pos/recover/email-sign-in', {
      email,
      code: lastCode(email),
    }).expect(200);
    expect(res.body.cafes.map((c: { store_id: string }) => c.store_id)).toEqual([cafe.storeId]);
    await recover(fresh, { ticket: res.body.ticket, store_id: cafe.storeId }).expect(200);
  });

  it('limits how many codes one address gets in an hour', async () => {
    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    const fresh = await registerPos(app);
    for (let i = 0; i < 5; i++) {
      await posCall(app, fresh, 'POST', '/api/pos/recover/email-code', {
        email: owner.email,
      }).expect(200);
    }
    await posCall(app, fresh, 'POST', '/api/pos/recover/email-code', { email: owner.email })
      .expect(429)
      .expect((r) => expect(r.body.error).toBe('too_many_codes'));
  });
});

describe('owners with two-step sign-in', () => {
  async function enableTwoFactor(email: string) {
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/api/owner/auth/login')
      .set(OWNER_CSRF)
      .send({ email, password: PASSWORD })
      .expect(200);
    const setup = await agent
      .post('/api/owner/me/2fa/setup')
      .set(OWNER_CSRF)
      .send({ password: PASSWORD })
      .expect(200);
    const step = currentStep();
    await agent
      .post('/api/owner/me/2fa/enable')
      .set(OWNER_CSRF)
      .send({ setup_token: setup.body.setup_token, code: totpCode(setup.body.secret, step) })
      .expect(200);
    return { secret: setup.body.secret as string, step };
  }

  it('asks for the app code after the password or the emailed code', async () => {
    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    const { secret, step } = await enableTwoFactor(owner.email);

    const fresh = await registerPos(app);
    const first = await signIn(fresh, owner.email).expect(200);
    expect(first.body).toEqual({ status: '2fa_required', challenge: expect.any(String) });
    // An owner-portal challenge is not a recovery challenge, and the other way round.
    const portal = await request(app.getHttpServer())
      .post('/api/owner/auth/login')
      .set(OWNER_CSRF)
      .send({ email: owner.email, password: PASSWORD })
      .expect(200);
    await posCall(app, fresh, 'POST', '/api/pos/recover/2fa', {
      challenge: portal.body.challenge_token,
      code: totpCode(secret, step + 1),
    }).expect(401);
    await request(app.getHttpServer())
      .post('/api/owner/auth/2fa')
      .set(OWNER_CSRF)
      .send({ challenge_token: first.body.challenge, code: totpCode(secret, step + 1) })
      .expect(401);

    const done = await posCall(app, fresh, 'POST', '/api/pos/recover/2fa', {
      challenge: first.body.challenge,
      code: totpCode(secret, step + 1),
    }).expect(200);
    expect(done.body.cafes.map((c: { store_id: string }) => c.store_id)).toEqual([cafe.storeId]);

    await posCall(app, fresh, 'POST', '/api/pos/recover/email-code', { email: owner.email }).expect(
      200,
    );
    const byEmail = await posCall(app, fresh, 'POST', '/api/pos/recover/email-sign-in', {
      email: owner.email,
      code: lastCode(owner.email),
    }).expect(200);
    expect(byEmail.body.status).toBe('2fa_required');
  });

  it('refuses a challenge once the password changed after it was given', async () => {
    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    const { secret, step } = await enableTwoFactor(owner.email);
    const fresh = await registerPos(app);
    const first = await signIn(fresh, owner.email).expect(200);

    await new Promise((resolve) => setTimeout(resolve, 5));
    await db
      .update(schema.owners)
      .set({ passwordChangedAt: new Date() })
      .where(eq(schema.owners.id, owner.id));
    await posCall(app, fresh, 'POST', '/api/pos/recover/2fa', {
      challenge: first.body.challenge,
      code: totpCode(secret, step + 1),
    })
      .expect(401)
      .expect((r) => expect(r.body.error).toBe('challenge_expired'));
  });
});

describe('owners whose password was set by an admin', () => {
  it('refuses the temporary password but lets an emailed code in', async () => {
    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    await db
      .update(schema.owners)
      .set({ mustChangePassword: true })
      .where(eq(schema.owners.id, owner.id));
    const fresh = await registerPos(app);

    await signIn(fresh, owner.email, 'wrong password').expect(401);
    await signIn(fresh, owner.email)
      .expect(403)
      .expect((r) => expect(r.body.error).toBe('password_change_required'));

    await posCall(app, fresh, 'POST', '/api/pos/recover/email-code', { email: owner.email }).expect(
      200,
    );
    const res = await posCall(app, fresh, 'POST', '/api/pos/recover/email-sign-in', {
      email: owner.email,
      code: lastCode(owner.email),
    }).expect(200);
    expect(res.body.cafes.map((c: { store_id: string }) => c.store_id)).toEqual([cafe.storeId]);
  });
});

describe('new outlet from sign-in', () => {
  const newOutlet = (pos: Pos, body: Record<string, unknown>) =>
    posCall(app, pos, 'POST', '/api/pos/recover/new-outlet', body);
  const membersOf = (storeId: string) =>
    db.select().from(schema.storeMembers).where(eq(schema.storeMembers.storeId, storeId));

  it('keeps the new store as an outlet of the owner, sharing a café’s customers', async () => {
    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    const fresh = await registerPos(app);

    const res = await signIn(fresh, owner.email).expect(200);
    expect(res.body.owner_account).toBe(true);
    expect(res.body.cafes[0]).toMatchObject({ store_id: cafe.storeId, owned: true });

    const opened = await newOutlet(fresh, {
      ticket: res.body.ticket,
      share_customers_with: cafe.storeId,
    }).expect(200);
    expect(opened.body).toMatchObject({ store_id: fresh.storeId, customers_shared: true });

    expect(await membersOf(fresh.storeId)).toMatchObject([
      { ownerId: owner.id, role: 'owner', isPrimary: true },
    ]);
    expect((await deviceOf(fresh.posId))?.storeId).toBe(fresh.storeId);
    const [outlet, shared] = [await storeOf(fresh.storeId), await storeOf(cafe.storeId)];
    expect(outlet?.status).not.toBe('deleted');
    expect(outlet?.brandId).not.toBeNull();
    expect(outlet?.brandId).toBe(shared?.brandId);

    const audit = await db
      .select()
      .from(schema.adminAuditLog)
      .where(
        and(
          eq(schema.adminAuditLog.action, 'store.outlet_opened'),
          eq(schema.adminAuditLog.targetId, fresh.storeId),
        ),
      );
    expect(audit).toHaveLength(1);
    const events = await db
      .select()
      .from(schema.ownerSecurityEvents)
      .where(eq(schema.ownerSecurityEvents.ownerId, owner.id));
    expect(events.map((e) => e.action)).toContain('owner.outlet_opened');
    expect(outbox.some((m) => m.to === owner.email && /new outlet/.test(m.subject))).toBe(true);

    // Asking again, as after a dropped connection, answers the same outlet once.
    await newOutlet(fresh, { ticket: res.body.ticket })
      .expect(200)
      .expect((r) => expect(r.body.store_id).toBe(fresh.storeId));
    expect(await membersOf(fresh.storeId)).toHaveLength(1);
  });

  it('opens the outlet but leaves customers apart when the café’s brand has another owner', async () => {
    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    const partner = await registerPos(app);
    await ownerOf(partner.storeId);
    const [brand] = await db.insert(schema.brands).values({ name: 'Shared' }).returning();
    await db
      .update(schema.stores)
      .set({ brandId: brand.id })
      .where(inArray(schema.stores.id, [cafe.storeId, partner.storeId]));

    const fresh = await registerPos(app);
    const res = await signIn(fresh, owner.email).expect(200);
    await newOutlet(fresh, { ticket: res.body.ticket, share_customers_with: cafe.storeId })
      .expect(200)
      .expect((r) => expect(r.body.customers_shared).toBe(false));
    expect(await membersOf(fresh.storeId)).toMatchObject([{ ownerId: owner.id, isPrimary: true }]);
    expect((await storeOf(fresh.storeId))?.brandId).not.toBe(brand.id);
  });

  it('makes a manager of the new store its primary owner', async () => {
    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    const fresh = await registerPos(app);
    await db
      .insert(schema.storeMembers)
      .values({ storeId: fresh.storeId, ownerId: owner.id, role: 'manager' });

    const res = await signIn(fresh, owner.email).expect(200);
    await newOutlet(fresh, { ticket: res.body.ticket, share_customers_with: cafe.storeId })
      .expect(200)
      .expect((r) => expect(r.body.customers_shared).toBe(true));
    expect(await membersOf(fresh.storeId)).toMatchObject([
      { ownerId: owner.id, role: 'owner', isPrimary: true },
    ]);
    const audit = await db
      .select()
      .from(schema.adminAuditLog)
      .where(
        and(
          eq(schema.adminAuditLog.action, 'store.outlet_opened'),
          eq(schema.adminAuditLog.targetId, fresh.storeId),
        ),
      );
    expect(audit).toHaveLength(1);
  });

  it('needs an owner account, its own POS and a store nobody else owns', async () => {
    const email = `cafe-${randomUUID().slice(0, 8)}@restrovia.test`;
    const verified = await registerPos(app);
    await db.update(schema.stores).set({ email }).where(eq(schema.stores.id, verified.storeId));
    await db
      .insert(schema.storeEmailVerifications)
      .values({ storeId: verified.storeId, verifiedAddress: email, verifiedAt: new Date() });
    const fresh = await registerPos(app);
    await posCall(app, fresh, 'POST', '/api/pos/recover/email-code', { email }).expect(200);
    const byEmail = await posCall(app, fresh, 'POST', '/api/pos/recover/email-sign-in', {
      email,
      code: lastCode(email),
    }).expect(200);
    expect(byEmail.body.owner_account).toBe(false);
    expect(byEmail.body.cafes[0]).toMatchObject({ store_id: verified.storeId, owned: false });
    await newOutlet(fresh, { ticket: byEmail.body.ticket })
      .expect(403)
      .expect((r) => expect(r.body.error).toBe('owner_account_required'));

    const cafe = await registerPos(app);
    const owner = await ownerOf(cafe.storeId);
    const res = await signIn(fresh, owner.email).expect(200);
    const thief = await registerPos(app);
    await newOutlet(thief, { ticket: res.body.ticket }).expect(401);
    const stranger = await registerPos(app);
    await newOutlet(fresh, { ticket: res.body.ticket, share_customers_with: stranger.storeId })
      .expect(404)
      .expect((r) => expect(r.body.error).toBe('store_not_found'));

    const claimed = await registerPos(app);
    await ownerOf(claimed.storeId);
    const late = await signIn(claimed, owner.email).expect(200);
    await newOutlet(claimed, { ticket: late.body.ticket })
      .expect(409)
      .expect((r) => expect(r.body.error).toBe('store_has_owner'));

    // Once this POS joined the café, the same sign-in can't also open it as an outlet.
    await recover(fresh, { ticket: res.body.ticket, store_id: cafe.storeId }).expect(200);
    const moved = { ...fresh, storeId: cafe.storeId };
    await newOutlet(moved, { ticket: res.body.ticket })
      .expect(409)
      .expect((r) => expect(r.body.error).toBe('already_connected'));
    expect(await membersOf(fresh.storeId)).toEqual([]);
  });
});
