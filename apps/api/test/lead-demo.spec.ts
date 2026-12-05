/** Booking a demo for a lead and sending the booking on WhatsApp. */
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import request from 'supertest';
import { SYSTEM_ROLE_IDS } from '@restrovia/shared';
import { CryptoService } from '../src/crypto/crypto.service.js';
import * as schema from '../src/db/schema/index.js';
import { WhatsAppService } from '../src/whatsapp/whatsapp.service.js';
import { createTestApp, resetDatabase, testDatabaseUrl } from './helpers.js';

const url = testDatabaseUrl();
const CSRF = { 'X-Restrovia-Admin': '1' };
let pool: Pool;
let db: NodePgDatabase<typeof schema>;
let app: NestExpressApplication;
let admin: ReturnType<typeof request.agent>;
let whatsapp: WhatsAppService;

const newLead = async (extra: Record<string, unknown>) =>
  (
    await admin
      .post('/api/admin/leads')
      .set(CSRF)
      .send({ source: 'cold_call', ...extra })
      .expect(201)
  ).body.id as string;

beforeAll(async () => {
  ({ pool, db } = await resetDatabase(url));
  process.env.ADMIN_LOGIN_LIMIT = '1000';
  app = await createTestApp(url);
  whatsapp = app.get(WhatsAppService);
  const [row] = await db
    .insert(schema.admins)
    .values({
      name: 'Maya',
      email: `super-${randomUUID().slice(0, 8)}@restrovia.test`,
      roleId: SYSTEM_ROLE_IDS.super_admin,
      passwordHash: await app.get(CryptoService).hashPassword('correct horse battery'),
    })
    .returning();
  admin = request.agent(app.getHttpServer());
  await admin
    .post('/api/admin/auth/login')
    .set(CSRF)
    .send({ email: row!.email, password: 'correct horse battery' })
    .expect(200);
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

describe('demo booking', () => {
  it('adds the demo follow-up and moves a new lead to demo booked', async () => {
    const id = await newLead({ business_name: 'Chai Point', phone: '+919811200001' });
    await admin
      .post(`/api/admin/leads/${id}/demo`)
      .set(CSRF)
      .send({ due_at: '2026-11-25T09:30:00.000Z' })
      .expect(201);
    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, id));
    expect(lead!.stage).toBe('demo_scheduled');
    const tasks = await db.select().from(schema.leadTasks).where(eq(schema.leadTasks.leadId, id));
    expect(tasks).toMatchObject([{ type: 'demo', title: 'Restrovia demo' }]);
  });

  it('sends the booking with the date and time in India and the host name', async () => {
    const id = await newLead({
      business_name: 'Dosa Corner',
      contact_name: 'Asha',
      phone: '+919811200002',
    });
    await admin
      .post(`/api/admin/leads/${id}/demo`)
      .set(CSRF)
      .send({ due_at: '2026-11-25T09:30:00.000Z' })
      .expect(201);
    await admin.post(`/api/admin/leads/${id}/demo/whatsapp`).set(CSRF).expect(201);
    const sent = whatsapp.outbox.filter((m) => m.to === '+919811200002');
    expect(sent).toEqual([
      {
        to: '+919811200002',
        template: 'restrovia_demo_booked',
        language: 'en',
        body: ['Asha', '25 Nov 2026', '3:00 PM', 'Maya'],
      },
    ]);
    const logged = await db
      .select()
      .from(schema.leadActivities)
      .where(eq(schema.leadActivities.leadId, id));
    expect(logged.some((a) => a.type === 'whatsapp' && a.body.startsWith('Sent the demo'))).toBe(
      true,
    );
  });

  it('refuses to send before a demo is booked, or without a phone', async () => {
    const noDemo = await newLead({ business_name: 'Idli House', phone: '+919811200003' });
    await admin.post(`/api/admin/leads/${noDemo}/demo/whatsapp`).set(CSRF).expect(400);
    const noPhone = await newLead({ business_name: 'No Phone Cafe' });
    await admin
      .post(`/api/admin/leads/${noPhone}/demo`)
      .set(CSRF)
      .send({ due_at: '2026-11-25T09:30:00.000Z' })
      .expect(201);
    await admin.post(`/api/admin/leads/${noPhone}/demo/whatsapp`).set(CSRF).expect(400);
  });

  it('notes the failure when WhatsApp rejects the message', async () => {
    const id = await newLead({ business_name: 'Pav Bhaji Point', phone: '+919811200004' });
    await admin
      .post(`/api/admin/leads/${id}/demo`)
      .set(CSRF)
      .send({ due_at: '2026-11-25T09:30:00.000Z' })
      .expect(201);
    vi.spyOn(whatsapp, 'sendTemplate').mockRejectedValueOnce(new Error('template not approved'));
    await admin.post(`/api/admin/leads/${id}/demo/whatsapp`).set(CSRF).expect(502);
    const logged = await db
      .select()
      .from(schema.leadActivities)
      .where(eq(schema.leadActivities.leadId, id));
    expect(logged.some((a) => a.body === 'The WhatsApp demo booking could not be sent.')).toBe(
      true,
    );
  });
});

describe('one-step demo booking', () => {
  const book = (id: string, body: Record<string, unknown>) =>
    admin
      .post(`/api/admin/leads/${id}/demo`)
      .set(CSRF)
      .send({ due_at: '2026-11-25T09:30:00.000Z', send_whatsapp: true, ...body });
  const detail = async (id: string) =>
    (await admin.get(`/api/admin/leads/${id}`).expect(200)).body as {
      lead: { stage: string };
      open_tasks: { id: string; type: string; assigned_admin_id: string | null }[];
      demo_message: { task_id: string; status: string } | null;
    };

  it('books the demo with the chosen host and sends the booking in one request', async () => {
    const [host] = await db
      .insert(schema.admins)
      .values({
        name: 'Ravi',
        email: `host-${randomUUID().slice(0, 8)}@restrovia.test`,
        roleId: SYSTEM_ROLE_IDS.super_admin,
        passwordHash: 'unused',
      })
      .returning();
    const id = await newLead({
      business_name: 'Momo Hut',
      contact_name: 'Tenzin',
      phone: '+919811200010',
    });
    const res = await book(id, { host_admin_id: host!.id }).expect(201);
    expect(res.body).toMatchObject({ whatsapp: 'sent' });
    expect(whatsapp.outbox.filter((m) => m.to === '+919811200010')).toEqual([
      {
        to: '+919811200010',
        template: 'restrovia_demo_booked',
        language: 'en',
        body: ['Tenzin', '25 Nov 2026', '3:00 PM', 'Ravi'],
      },
    ]);
    const lead = await detail(id);
    expect(lead.lead.stage).toBe('demo_scheduled');
    expect(lead.open_tasks).toMatchObject([
      { id: res.body.id, type: 'demo', assigned_admin_id: host!.id },
    ]);
    expect(lead.demo_message).toMatchObject({ task_id: res.body.id, status: 'sent' });
  });

  it('keeps the demo when the send fails and reports it, then a retry succeeds', async () => {
    const id = await newLead({ business_name: 'Vada Pav Co', phone: '+919811200011' });
    vi.spyOn(whatsapp, 'sendTemplate').mockRejectedValueOnce(new Error('template paused'));
    const res = await book(id, {}).expect(201);
    expect(res.body).toMatchObject({ whatsapp: 'failed', error: 'whatsapp_failed' });
    let lead = await detail(id);
    expect(lead.lead.stage).toBe('demo_scheduled');
    expect(lead.open_tasks.map((t) => t.id)).toEqual([res.body.id]);
    expect(lead.demo_message).toMatchObject({ task_id: res.body.id, status: 'failed' });

    await admin.post(`/api/admin/leads/${id}/demo/whatsapp`).set(CSRF).expect(201);
    lead = await detail(id);
    expect(lead.demo_message).toMatchObject({ task_id: res.body.id, status: 'sent' });
  });

  it('refuses to send to a lead without a phone and books nothing', async () => {
    const id = await newLead({ business_name: 'Phoneless Dhaba' });
    await book(id, {}).expect(400);
    const lead = await detail(id);
    expect(lead.open_tasks).toEqual([]);
    expect(lead.lead.stage).toBe('new');
  });

  it('books without sending when the tick box is off', async () => {
    const id = await newLead({ business_name: 'Quiet Cafe', phone: '+919811200012' });
    const res = await book(id, { send_whatsapp: false }).expect(201);
    expect(res.body).toMatchObject({ whatsapp: null });
    expect(whatsapp.outbox.filter((m) => m.to === '+919811200012')).toEqual([]);
    expect((await detail(id)).demo_message).toBeNull();
  });

  it('resends the booking when asked again', async () => {
    const id = await newLead({ business_name: 'Twice Told', phone: '+919811200013' });
    await book(id, {}).expect(201);
    await admin.post(`/api/admin/leads/${id}/demo/whatsapp`).set(CSRF).expect(201);
    expect(whatsapp.outbox.filter((m) => m.to === '+919811200013')).toHaveLength(2);
    expect((await detail(id)).demo_message).toMatchObject({ status: 'sent' });
  });
});
