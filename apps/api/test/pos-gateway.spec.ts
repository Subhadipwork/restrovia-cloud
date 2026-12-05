/** Enrolling a café with the ordering gateway on its behalf, so the operator setup code stays here. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import * as schema from '../src/db/schema/index.js';
import { createTestApp, posCall, registerPos, resetDatabase, testDatabaseUrl } from './helpers.js';

const url = testDatabaseUrl();
const TOKEN = 'operator-setup-code-0123456789abcdef';
let pool: Pool;
let db: NodePgDatabase<typeof schema>;
let app: NestExpressApplication;
let gateway: Server;
let next: { status: number; body: unknown } | null = null;
const received: { auth?: string; body: Record<string, unknown> }[] = [];

beforeAll(async () => {
  gateway = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as Record<string, unknown>;
      received.push({ auth: req.headers.authorization, body });
      const reply = next ?? {
        status: 201,
        body: {
          store_id: 'a1b2c3d4e5f60718',
          domain: typeof body.domain === 'string' ? body.domain : 'maple-cafe-ab12.order.restrovia.test',
          plan: 'paid',
          credential: 'flo_gw_a1b2c3d4e5f60718_secret',
          dns: { cname: { name: 'x', value: 'y' }, txt: { name: 'x', value: 'y' } },
        },
      };
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  process.env.GATEWAY_URL = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/`;
  process.env.GATEWAY_ENROLLMENT_TOKEN = TOKEN;
  ({ pool, db } = await resetDatabase(url));
  app = await createTestApp(url);
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
  await new Promise((resolve) => gateway?.close(resolve));
  delete process.env.GATEWAY_URL;
  delete process.env.GATEWAY_ENROLLMENT_TOKEN;
});

async function allow(storeId: string, code: string) {
  const [addon] = await db.select().from(schema.addons).where(eq(schema.addons.code, code));
  await db
    .insert(schema.storeAddons)
    .values({ storeId, addonId: addon.id, status: 'active', source: 'free' });
}

const enrol = (pos: Awaited<ReturnType<typeof registerPos>>) =>
  posCall(app, pos, 'POST', '/api/pos/gateway/enrollment', {});

describe('POST /api/pos/gateway/enrollment', () => {
  it('needs Table QR or online ordering', async () => {
    const pos = await registerPos(app);
    const res = await enrol(pos).expect(403);
    expect(res.body).toMatchObject({ error: 'addon_required' });
    expect(received).toHaveLength(0);
  });

  it('enrols with the operator code, returns only the café credential, and keeps the address', async () => {
    const pos = await registerPos(app);
    await db.update(schema.stores).set({ name: 'Maple Cafe' }).where(eq(schema.stores.id, pos.storeId));
    await allow(pos.storeId, 'table_qr');

    const first = await enrol(pos).expect(200);
    expect(received.at(-1)).toMatchObject({ auth: `Bearer ${TOKEN}`, body: { name: 'Maple Cafe' } });
    expect(first.body.url).toBe(process.env.GATEWAY_URL!.replace(/\/$/, ''));
    expect(first.body.enrollment).toMatchObject({
      domain: 'maple-cafe-ab12.order.restrovia.test',
      credential: 'flo_gw_a1b2c3d4e5f60718_secret',
    });
    expect(JSON.stringify(first.body)).not.toContain(TOKEN);
    const [row] = await db
      .select()
      .from(schema.gatewayEnrollments)
      .where(eq(schema.gatewayEnrollments.storeId, pos.storeId));
    expect(row).toMatchObject({ domain: 'maple-cafe-ab12.order.restrovia.test' });
    expect(JSON.stringify(row)).not.toContain('secret');

    await enrol(pos).expect(200);
    expect(received.at(-1)!.body).toEqual({ domain: 'maple-cafe-ab12.order.restrovia.test' });
  });

  it('reports a gateway that refuses or cannot be reached', async () => {
    const pos = await registerPos(app);
    await allow(pos.storeId, 'table_qr');
    next = { status: 503, body: { error: { code: 'gateway_full' } } };
    expect((await enrol(pos).expect(503)).body).toMatchObject({ error: 'gateway_full' });
    next = { status: 401, body: { error: { code: 'invalid_setup_code' } } };
    expect((await enrol(pos).expect(502)).body).toMatchObject({ error: 'enroll_failed' });
    next = null;
  });
});
