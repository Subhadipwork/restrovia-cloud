import {
  BadGatewayException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { eq } from 'drizzle-orm';
import type { Env } from '../config/env.js';
import { DB, type Database } from '../db/database.module.js';
import { gatewayEnrollments, stores } from '../db/schema/index.js';
import type { PosDevice } from '../pos/pos-auth.guard.js';
import { LicensingService } from '../pos/licensing.service.js';

const ENROLL_PATH = '/v1/enroll';
const TIMEOUT_MS = 15_000;
const STORE_ID = /^[a-f0-9]{16}$/;

type EnrollReply = {
  store_id: string;
  domain: string;
  plan: string;
  credential: string;
  dns: unknown;
};

/**
 * Connects a café with Table QR or online ordering to Restrovia's ordering gateway. The API enrols
 * the café with the gateway's operator setup code, which never leaves the API, and hands the POS
 * only that café's own credential. A café enrolled before gets the same address again.
 */
@Injectable()
export class PosGatewayService {
  private readonly url: string | null;
  private readonly token: string | null;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly licensing: LicensingService,
    config: ConfigService<Env, true>,
  ) {
    this.url = config.get('GATEWAY_URL', { infer: true })?.replace(/\/+$/, '') ?? null;
    this.token = config.get('GATEWAY_ENROLLMENT_TOKEN', { infer: true }) ?? null;
  }

  async enrol(device: PosDevice) {
    if (!this.url || !this.token) {
      throw new ServiceUnavailableException({ error: 'gateway_not_configured' });
    }
    const state = await this.licensing.stateFor(device.storeId);
    if (!state.features.includes('table_qr') && !state.features.includes('online_ordering')) {
      throw new ForbiddenException({ error: 'addon_required', addon: 'table_qr' });
    }
    const [store, previous] = await Promise.all([
      this.db.query.stores.findFirst({ where: eq(stores.id, device.storeId) }),
      this.db.query.gatewayEnrollments.findFirst({
        where: eq(gatewayEnrollments.storeId, device.storeId),
      }),
    ]);
    if (!store) throw new NotFoundException({ error: 'store_not_found' });

    const reply = await this.callGateway(
      previous ? { domain: previous.domain } : { name: store.name.slice(0, 60) },
    );
    const values = { gatewayStoreId: reply.store_id, domain: reply.domain, enrolledAt: new Date() };
    await this.db
      .insert(gatewayEnrollments)
      .values({ storeId: device.storeId, ...values })
      .onConflictDoUpdate({ target: gatewayEnrollments.storeId, set: values });
    return { url: this.url, enrollment: reply };
  }

  private async callGateway(body: Record<string, string>): Promise<EnrollReply> {
    let res: Response;
    try {
      res = await fetch(`${this.url}${ENROLL_PATH}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new BadGatewayException({ error: 'gateway_unreachable' });
    }
    const data = (await res.json().catch(() => null)) as Partial<EnrollReply> | null;
    if (res.status === 503) throw new ServiceUnavailableException({ error: 'gateway_full' });
    if (
      res.status !== 201 ||
      !data ||
      !STORE_ID.test(String(data.store_id)) ||
      typeof data.domain !== 'string' ||
      typeof data.credential !== 'string' ||
      !data.dns
    ) {
      throw new BadGatewayException({ error: 'enroll_failed' });
    }
    return data as EnrollReply;
  }
}
