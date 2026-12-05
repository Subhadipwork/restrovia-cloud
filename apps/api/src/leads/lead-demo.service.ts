import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AdminRow } from '../admin/admin-auth.service.js';
import type { Env } from '../config/env.js';
import { DB, type Database } from '../db/database.module.js';
import { admins } from '../db/schema/admin.js';
import { leadActivities, leadTasks, leads } from '../db/schema/leads.js';
import { WhatsAppService } from '../whatsapp/whatsapp.service.js';
import { DEMO_BOOKING_KIND, LeadsService } from './leads.service.js';

const TIME_ZONE = 'Asia/Kolkata';
const BEFORE_DEMO = new Set(['new', 'contacted', 'qualified']);

type DemoInput = {
  due_at: string;
  title?: string;
  host_admin_id?: string;
  send_whatsapp?: boolean;
};
type DemoTask = { id: string; dueAt: Date; assignedAdminId: string | null };
type LeadContact = {
  phone: string | null;
  contactName: string | null;
  assignedAdminId: string | null;
};

const demoColumns = {
  id: leadTasks.id,
  dueAt: leadTasks.dueAt,
  assignedAdminId: leadTasks.assignedAdminId,
};

/** Books a demo for a lead and tells the lead about it on WhatsApp. */
@Injectable()
export class LeadDemoService {
  private readonly template: string;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly leads: LeadsService,
    private readonly whatsapp: WhatsAppService,
    config: ConfigService<Env, true>,
  ) {
    this.template = config.get('WHATSAPP_DEMO_BOOKED_TEMPLATE', { infer: true });
  }

  /**
   * Adds the demo as a follow-up, moves a lead that has not reached the demo stage to it and,
   * when asked, sends the booking. A failed send keeps the demo and is reported in `whatsapp`.
   */
  async schedule(id: string, input: DemoInput, admin: AdminRow, ip: string | null) {
    const lead = await this.leadFor(id);
    if (input.send_whatsapp && !lead.phone) {
      throw new BadRequestException({ error: 'lead_has_no_phone' });
    }
    const { id: taskId } = await this.leads.addTask(
      id,
      {
        type: 'demo',
        title: input.title || 'Restrovia demo',
        due_at: input.due_at,
        ...(input.host_admin_id ? { assigned_admin_id: input.host_admin_id } : {}),
      },
      admin,
      ip,
    );
    if (BEFORE_DEMO.has(lead.stage)) {
      await this.leads.changeStage(id, { stage: 'demo_scheduled' }, admin, ip);
    }
    if (!input.send_whatsapp) return { id: taskId, whatsapp: null };

    const [task] = await this.db
      .select(demoColumns)
      .from(leadTasks)
      .where(eq(leadTasks.id, taskId));
    return (await this.deliver(id, lead, task!, admin))
      ? { id: taskId, whatsapp: 'sent' as const }
      : { id: taskId, whatsapp: 'failed' as const, error: 'whatsapp_failed' };
  }

  /** Sends (or resends) the booking for the lead's next open demo. */
  async sendBookingMessage(id: string, admin: AdminRow) {
    const lead = await this.leadFor(id);
    if (!lead.phone) throw new BadRequestException({ error: 'lead_has_no_phone' });
    const [demo] = await this.db
      .select(demoColumns)
      .from(leadTasks)
      .where(and(eq(leadTasks.leadId, id), eq(leadTasks.type, 'demo'), isNull(leadTasks.doneAt)))
      .orderBy(asc(leadTasks.dueAt))
      .limit(1);
    if (!demo) throw new BadRequestException({ error: 'no_demo_scheduled' });
    if (!(await this.deliver(id, lead, demo, admin))) {
      throw new BadGatewayException({ error: 'whatsapp_failed' });
    }
    return { ok: true };
  }

  private async leadFor(id: string) {
    const [lead] = await this.db
      .select({
        phone: leads.phoneE164,
        contactName: leads.contactName,
        assignedAdminId: leads.assignedAdminId,
        stage: leads.stage,
      })
      .from(leads)
      .where(and(eq(leads.id, id), isNull(leads.deletedAt)));
    if (!lead) throw new NotFoundException({ error: 'lead_not_found' });
    return lead;
  }

  /** Sends the template and records the result on the lead timeline. */
  private async deliver(id: string, lead: LeadContact, demo: DemoTask, admin: AdminRow) {
    const hostId = demo.assignedAdminId ?? lead.assignedAdminId ?? admin.id;
    const [host] = await this.db
      .select({ name: admins.name })
      .from(admins)
      .where(eq(admins.id, hostId));
    const { date, time } = indiaDateTime(demo.dueAt);
    const meta = { kind: DEMO_BOOKING_KIND, task_id: demo.id, template: this.template };
    const now = new Date();
    try {
      const messageId = await this.whatsapp.sendTemplate({
        to: lead.phone!,
        template: this.template,
        language: 'en',
        body: [lead.contactName?.trim() || 'there', date, time, host?.name ?? admin.name],
      });
      await this.db.insert(leadActivities).values({
        leadId: id,
        adminId: admin.id,
        type: 'whatsapp',
        body: `Sent the demo booking (${date}, ${time}) on WhatsApp.`,
        meta: { ...meta, ...(messageId ? { message_id: messageId } : {}) },
        occurredAt: now,
      });
      return true;
    } catch (err) {
      await this.db.insert(leadActivities).values({
        leadId: id,
        adminId: admin.id,
        type: 'note',
        body: 'The WhatsApp demo booking could not be sent.',
        meta: { ...meta, error: (err as Error).message.slice(0, 300) },
        occurredAt: now,
      });
      return false;
    }
  }
}

/** `25 Nov 2026` and `3:00 PM` in India time, as the template shows them. */
function indiaDateTime(at: Date) {
  const date = at.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: TIME_ZONE,
  });
  const time = at
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TIME_ZONE })
    .replace(/\s+/g, ' ');
  return { date, time };
}
