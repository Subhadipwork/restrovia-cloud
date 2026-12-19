/** A one-time code from Restrovia support brings a café back on a reinstalled POS. */
import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { and, eq, gt } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import request from 'supertest';
import { SYSTEM_ROLE_IDS } from '@restrovia/shared';
import { CryptoService } from '../src/crypto/crypto.service.js';
import * as schema from '../src/db/schema/index.js';
import { normalizeSupportCode } from '../src/pos/recovery.service.js';
import { createTestApp, posCall, registerPos, resetDatabase, testDatabaseUrl } from './helpers.js';

const url = testDatabaseUrl();
let pool: Pool;
let db: NodePgDatabase<typeof schema>;
let app: NestExpressApplication;

const ADMIN_CSRF = { 'X-Restrovia-Admin': '1' };
const PASSWORD = 'tea garden 42';
const HOUR = 3_600_000;

type Pos = Awaited<ReturnType<typeof registerPos>>;
type Agent = ReturnType<typeof request.agent>;

beforeAll(async () => {
  ({ pool, db } = await resetDatabase(url));
  process.env.ADMIN_LOGIN_LIMIT = '1000';
  process.env.OWNER_AUTH_LIMIT = '1000';
  app = await createTestApp(url);
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

const computer = () => createHash('sha256').update(`machine:${randomUUID()}`).digest('hex');

async function adminAgent(role: 'support' | 'sales' = 'support'): Promise<Agent> {
  const [admin] = await db
    .insert(schema.admins)
    .values({
      name: 'Support',
      email: `support-${randomUUID().slice(0, 8)}@restrovia.test`,
      roleId: SYSTEM_ROLE_IDS[role],
      passwordHash: await app.get(CryptoService).hashPassword(PASSWORD),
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

const makeCode = (admin: Agent, storeId: string) =>
  admin.post(`/api/admin/stores/${storeId}/recovery-code`).set(ADMIN_CSRF);

const redeem = (pos: Pos, code: string) =>
  posCall(app, pos, 'POST', '/api/pos/recover/support-code', { code });

const audits = (action: string, storeId: string) =>
  db
    .select()
    .from(schema.adminAuditLog)
    .where(
      and(eq(schema.adminAuditLog.action, action), eq(schema.adminAuditLog.targetId, storeId)),
    );

describe('recovery code from support', () => {
  it('reads codes the way people type them', () => {
    expect(normalizeSupportCode('RV-AB2C-3DEF')).toBe('AB2C3DEF');
    expect(normalizeSupportCode(' rv ab2c 3def ')).toBe('AB2C3DEF');
    expect(normalizeSupportCode('ab2c3def')).toBe('AB2C3DEF');
    expect(normalizeSupportCode('RV-AB2C-3DE0')).toBeNull();
    expect(normalizeSupportCode('RV-AB2C-3DE')).toBeNull();
  });

  it('brings the café back on a fresh POS, once', async () => {
    const cafe = await registerPos(app);
    const admin = await adminAgent();
    const made = await makeCode(admin, cafe.storeId).expect(200);
    expect(made.body.code).toMatch(/^RV-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    const hours = (new Date(made.body.expires_at).getTime() - Date.now()) / HOUR;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);
    expect(await audits('store.recovery_code_created', cafe.storeId)).toHaveLength(1);
    const [stored] = await db
      .select()
      .from(schema.storeRecoveryCodes)
      .where(eq(schema.storeRecoveryCodes.storeId, cafe.storeId));
    expect(stored.codeHash.toString('hex')).not.toContain(made.body.code);

    const fresh = await registerPos(app);
    const typed = made.body.code.toLowerCase().replace(/-/g, ' ');
    const res = await redeem(fresh, typed).expect(200);
    expect(res.body).toMatchObject({ status: 'ok', owner_account: false });
    expect(res.body.cafes.map((c: { store_id: string }) => c.store_id)).toEqual([cafe.storeId]);
    expect(res.body.cafes[0].owned).toBe(false);

    await posCall(app, fresh, 'POST', '/api/pos/recover/new-outlet', { ticket: res.body.ticket })
      .expect(403)
      .expect((r) => expect(r.body.error).toBe('owner_account_required'));
    await posCall(app, fresh, 'POST', '/api/pos/recover', {
      ticket: res.body.ticket,
      store_id: cafe.storeId,
      mode: 'replace',
      machine_id_hash: computer(),
    }).expect(200);
    const moved = await db.query.posDevices.findFirst({
      where: eq(schema.posDevices.id, fresh.posId),
    });
    expect(moved?.storeId).toBe(cafe.storeId);
    const [recovered] = await audits('store.pos_recovered', cafe.storeId);
    expect(recovered.details).toMatchObject({ via: 'support_code', email: null, owner_id: null });

    const [used] = await db
      .select()
      .from(schema.storeRecoveryCodes)
      .where(eq(schema.storeRecoveryCodes.storeId, cafe.storeId));
    expect(used.usedAt).not.toBeNull();
    expect(used.usedByDevice).toBe(fresh.posId);
    await redeem(await registerPos(app), made.body.code)
      .expect(401)
      .expect((r) => expect(r.body.error).toBe('invalid_code'));
  });

  it('stops the earlier code when support makes a new one', async () => {
    const cafe = await registerPos(app);
    const admin = await adminAgent();
    const first = (await makeCode(admin, cafe.storeId).expect(200)).body.code;
    const second = (await makeCode(admin, cafe.storeId).expect(200)).body.code;
    const fresh = await registerPos(app);
    await redeem(fresh, first).expect(401);
    await redeem(fresh, second).expect(200);
  });

  it('leaves one live code when support makes several at once', async () => {
    const cafe = await registerPos(app);
    const admin = await adminAgent();
    await Promise.all(Array.from({ length: 5 }, () => makeCode(admin, cafe.storeId).expect(200)));
    const live = await db
      .select()
      .from(schema.storeRecoveryCodes)
      .where(
        and(
          eq(schema.storeRecoveryCodes.storeId, cafe.storeId),
          gt(schema.storeRecoveryCodes.expiresAt, new Date()),
        ),
      );
    expect(live).toHaveLength(1);
  });

  it('refuses expired codes, removed cafés, unknown codes and admins without device rights', async () => {
    const cafe = await registerPos(app);
    const admin = await adminAgent();
    const fresh = await registerPos(app);

    const expired = (await makeCode(admin, cafe.storeId).expect(200)).body.code;
    await db
      .update(schema.storeRecoveryCodes)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.storeRecoveryCodes.storeId, cafe.storeId));
    await redeem(fresh, expired).expect(401);

    const removed = (await makeCode(admin, cafe.storeId).expect(200)).body.code;
    await db
      .update(schema.stores)
      .set({ status: 'deleted' })
      .where(eq(schema.stores.id, cafe.storeId));
    await redeem(fresh, removed).expect(401);
    await makeCode(admin, cafe.storeId)
      .expect(404)
      .expect((r) => expect(r.body.error).toBe('store_not_found'));

    await redeem(fresh, 'RV-2222-2222').expect(401);
    await redeem(fresh, 'RV-0000-0000')
      .expect(401)
      .expect((r) => expect(r.body.error).toBe('invalid_code'));

    const other = await registerPos(app);
    await makeCode(await adminAgent('sales'), other.storeId).expect(403);
    expect(await audits('store.recovery_code_created', other.storeId)).toHaveLength(0);
  });
});
