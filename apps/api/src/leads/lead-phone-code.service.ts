import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { eq, sql } from 'drizzle-orm';
import type { Env } from '../config/env.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { DB, type Database } from '../db/database.module.js';
import { leadPhoneCodes } from '../db/schema/leads.js';
import { WhatsAppService } from '../whatsapp/whatsapp.service.js';
import { normalizePhone } from './public-lead-schema.js';

const MINUTE = 60_000;
const CODE_LIFETIME = 10 * MINUTE;
const RESEND_GAP = 30_000;
const SEND_WINDOW = 60 * MINUTE;
const SENDS_PER_WINDOW = 5;
const MAX_ATTEMPTS = 5;

export type CodeCheck = 'ok' | 'wrong_code' | 'code_expired';

/** WhatsApp codes that prove a website visitor can receive messages on the number they typed. */
@Injectable()
export class LeadPhoneCodeService {
  private readonly log = new Logger(LeadPhoneCodeService.name);
  private readonly template: string;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly crypto: CryptoService,
    private readonly whatsapp: WhatsAppService,
    config: ConfigService<Env, true>,
  ) {
    this.template = config.get('WHATSAPP_LEAD_CODE_TEMPLATE', { infer: true });
  }

  private hash(phone: string, code: string): Buffer {
    return this.crypto.sha256(`${phone}:${code}`);
  }

  async send(rawPhone: string): Promise<void> {
    const phone = normalizePhone(rawPhone);
    if (!phone) throw new BadRequestException({ error: 'invalid_phone' });

    const code = this.crypto.randomDigits(6);
    const now = new Date();
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(leadPhoneCodes)
        .where(eq(leadPhoneCodes.phoneE164, phone))
        .for('update');
      if (row && now.getTime() - row.sentAt.getTime() < RESEND_GAP) {
        throw new HttpException({ error: 'wait_before_resending' }, HttpStatus.TOO_MANY_REQUESTS);
      }
      const freshWindow = !row || now.getTime() - row.windowStartedAt.getTime() >= SEND_WINDOW;
      if (!freshWindow && row.sentCount >= SENDS_PER_WINDOW) {
        throw new HttpException({ error: 'too_many_codes' }, HttpStatus.TOO_MANY_REQUESTS);
      }
      const values = {
        codeHash: this.hash(phone, code),
        expiresAt: new Date(now.getTime() + CODE_LIFETIME),
        attempts: 0,
        sentAt: now,
        sentCount: freshWindow ? 1 : row.sentCount + 1,
        windowStartedAt: freshWindow ? now : row.windowStartedAt,
      };
      await tx
        .insert(leadPhoneCodes)
        .values({ phoneE164: phone, ...values })
        .onConflictDoUpdate({ target: leadPhoneCodes.phoneE164, set: values });
    });

    try {
      await this.whatsapp.sendTemplate({
        to: phone,
        template: this.template,
        language: 'en',
        body: [code],
        copyCode: code,
      });
    } catch (err) {
      this.log.error(`Verification code to ${phone} failed: ${(err as Error).message}`);
      // Let the visitor try again straight away rather than wait out the resend gap.
      await this.db
        .update(leadPhoneCodes)
        .set({ sentAt: new Date(0), sentCount: sql`${leadPhoneCodes.sentCount} - 1` })
        .where(eq(leadPhoneCodes.phoneE164, phone));
      throw new ServiceUnavailableException({ error: 'whatsapp_unavailable' });
    }
  }

  /** A correct code is used up; each wrong guess counts towards the limit. */
  async check(phone: string, code: string): Promise<CodeCheck> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(leadPhoneCodes)
        .where(eq(leadPhoneCodes.phoneE164, phone))
        .for('update');
      if (!row || row.expiresAt <= new Date() || row.attempts >= MAX_ATTEMPTS) {
        return 'code_expired';
      }
      if (!this.crypto.safeEqual(row.codeHash, this.hash(phone, code))) {
        await tx
          .update(leadPhoneCodes)
          .set({ attempts: row.attempts + 1 })
          .where(eq(leadPhoneCodes.phoneE164, phone));
        return 'wrong_code';
      }
      await tx
        .update(leadPhoneCodes)
        .set({ expiresAt: new Date(0) })
        .where(eq(leadPhoneCodes.phoneE164, phone));
      return 'ok';
    });
  }
}
