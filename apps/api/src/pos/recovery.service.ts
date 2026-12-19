import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { and, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  CURRENT_SUBSCRIPTION_STATUSES,
  OWNER_AUTH,
  POS_RECOVERY,
  type PosRecover,
  type PosRecoverNewOutlet,
  type PosRecoveryTwoFactor,
} from '@restrovia/shared';
import { writeAudit } from '../admin/audit.js';
import { OwnerCustomersService } from '../owner-customers/owner-customers.service.js';
import { storeCode } from '../common/store-code.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { DB, type Database } from '../db/database.module.js';
import {
  owners,
  plans,
  posBackupFiles,
  posDevices,
  posRecoveryCodes,
  storeEmailVerifications,
  storeMembers,
  storeRecoveryCodes,
  stores,
  subscriptions,
} from '../db/schema/index.js';
import { EmailService } from '../email/email.service.js';
import { message } from '../owner/owner-emails.js';
import { OwnerAuthService } from '../owner/owner-auth.service.js';
import {
  isLocked,
  recordEvent,
  type OwnerRow,
  type RequestContext,
} from '../owner/owner-sessions.js';
import { DeviceMoveService } from './device-move.service.js';
import { deviceLastSeen, isOnline } from './device-status.js';
import type { PosDevice } from './pos-auth.guard.js';
import { isUniqueViolation } from './register.service.js';

/**
 * How the person proved who they are: an owner-portal password, a code sent to an email, or a
 * one-time code Restrovia support gave them for one café.
 */
type Proof = 'password' | 'email' | 'support_code';

/** The café list a sign-in answers; only the POS that signed in can use it. */
type Ticket = {
  kind: 'ticket';
  deviceId: string;
  ownerId: string | null;
  via: Proof;
  email: string | null;
  storeIds: string[];
  exp: number;
};

/** A first step passed, waiting for the owner's two-step code. */
type Challenge = {
  kind: 'challenge';
  deviceId: string;
  ownerId: string;
  via: Proof;
  email: string;
  exp: number;
  iat: number;
  failedAtStart: number;
};

export type RecoveryCafe = {
  store_id: string;
  store_code: string;
  name: string;
  address: string | null;
  licence: { status: string; plan_name: string | null; ends_at: string | null } | null;
  last_seen_at: string | null;
  computers: {
    id: string;
    name: string | null;
    platform: string | null;
    last_seen_at: string | null;
    online: boolean;
  }[];
  backups: number;
  latest_backup_at: string | null;
  /** The person owns it in the owner portal, so a new outlet can share its customers. */
  owned: boolean;
};

export type RecoverySignIn =
  | {
      status: 'ok';
      ticket: string;
      expires_at: string;
      /** The person has an owner account, so this POS can be opened as a new outlet. */
      owner_account: boolean;
      cafes: RecoveryCafe[];
    }
  | { status: '2fa_required'; challenge: string };

const MINUTE = 60_000;
const invalidCode = () => new UnauthorizedException({ error: 'invalid_code' });
const ticketExpired = () => new UnauthorizedException({ error: 'ticket_expired' });
const challengeExpired = () => new UnauthorizedException({ error: 'challenge_expired' });
const passwordChangeRequired = () => new ForbiddenException({ error: 'password_change_required' });

/** No 0/O or 1/I/L: support reads these codes out over the phone or WhatsApp. */
const SUPPORT_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** `rv-ab2c 3def` and `AB2C3DEF` are the same code; anything not 8 code characters is none. */
export function normalizeSupportCode(input: string): string | null {
  let key = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (key.length === 10 && key.startsWith('RV')) key = key.slice(2);
  return key.length === 8 && [...key].every((c) => SUPPORT_CODE_ALPHABET.includes(c)) ? key : null;
}

/**
 * Sign-in on a POS that was installed again (formatted computer, deleted data folder, new PC):
 * the owner proves who they are, picks their café and this POS moves into it with
 * DeviceMoveService, keeping the café's plan, history and cloud backups.
 */
@Injectable()
export class PosRecoveryService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly crypto: CryptoService,
    private readonly ownerAuth: OwnerAuthService,
    private readonly moves: DeviceMoveService,
    private readonly email: EmailService,
    private readonly customers: OwnerCustomersService,
  ) {}

  async signIn(
    device: PosDevice,
    email: string,
    password: string,
    ctx: RequestContext,
  ): Promise<RecoverySignIn> {
    const owner = await this.ownerAuth.checkPassword(email, password, ctx);
    // A password set by an admin is temporary: the owner portal also refuses it until replaced.
    if (owner.mustChangePassword) throw passwordChangeRequired();
    if (owner.totpSecretEnc) return this.challengeFor(device, owner, 'password', email);
    return this.ticketFor(device, owner, 'password', email);
  }

  /**
   * Emails a code when the address belongs to an owner or to a café that confirmed it. The answer
   * is the same either way, so the form can't be used to find out which addresses are known.
   */
  async sendEmailCode(device: PosDevice, email: string): Promise<{ sent: true }> {
    const now = new Date();
    const [recent] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(posRecoveryCodes)
      .where(
        and(
          eq(posRecoveryCodes.email, email),
          gt(posRecoveryCodes.createdAt, new Date(now.getTime() - 60 * MINUTE)),
        ),
      );
    if ((recent?.n ?? 0) >= POS_RECOVERY.codesPerHour) {
      throw new HttpException({ error: 'too_many_codes' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    const code = this.crypto.randomDigits(POS_RECOVERY.codeDigits);
    await this.db.transaction(async (tx) => {
      // An earlier code from this POS stops working once a new one is sent.
      await tx
        .update(posRecoveryCodes)
        .set({ usedAt: now })
        .where(
          and(
            eq(posRecoveryCodes.deviceId, device.id),
            eq(posRecoveryCodes.email, email),
            isNull(posRecoveryCodes.usedAt),
          ),
        );
      await tx.insert(posRecoveryCodes).values({
        deviceId: device.id,
        email,
        codeHash: this.codeHash(email, code),
        expiresAt: new Date(now.getTime() + POS_RECOVERY.codeMinutes * MINUTE),
      });
    });
    const owner = await this.activeOwner(email);
    const known = owner !== null || (await this.verifiedStoreIds(email)).length > 0;
    if (known) this.email.queue(recoveryEmails.code(email, code));
    return { sent: true };
  }

  async emailSignIn(device: PosDevice, email: string, code: string): Promise<RecoverySignIn> {
    const now = new Date();
    const [pending] = await this.db
      .select()
      .from(posRecoveryCodes)
      .where(
        and(
          eq(posRecoveryCodes.deviceId, device.id),
          eq(posRecoveryCodes.email, email),
          isNull(posRecoveryCodes.usedAt),
          gt(posRecoveryCodes.expiresAt, now),
        ),
      )
      .orderBy(desc(posRecoveryCodes.createdAt))
      .limit(1);
    if (!pending || pending.attempts >= POS_RECOVERY.codeAttempts) throw invalidCode();
    if (!this.crypto.safeEqual(pending.codeHash, this.codeHash(email, code))) {
      await this.db
        .update(posRecoveryCodes)
        .set({ attempts: sql`${posRecoveryCodes.attempts} + 1` })
        .where(eq(posRecoveryCodes.id, pending.id));
      throw invalidCode();
    }
    const used = await this.db
      .update(posRecoveryCodes)
      .set({ usedAt: now })
      .where(and(eq(posRecoveryCodes.id, pending.id), isNull(posRecoveryCodes.usedAt)))
      .returning({ id: posRecoveryCodes.id });
    if (used.length === 0) throw invalidCode();

    const owner = await this.activeOwner(email);
    // The emailed code replaces the password, not the owner's two-step code.
    if (owner?.totpSecretEnc) return this.challengeFor(device, owner, 'email', email);
    return this.ticketFor(device, owner, 'email', email);
  }

  async completeTwoFactor(
    device: PosDevice,
    input: PosRecoveryTwoFactor,
    ctx: RequestContext,
  ): Promise<RecoverySignIn> {
    const challenge = this.open<Challenge>(input.challenge, 'challenge');
    if (!challenge || challenge.deviceId !== device.id || challenge.exp < Date.now()) {
      throw challengeExpired();
    }
    const owner = await this.db.query.owners.findFirst({ where: eq(owners.id, challenge.ownerId) });
    if (
      !owner ||
      owner.status !== 'active' ||
      !owner.totpSecretEnc ||
      isLocked(owner) ||
      (owner.passwordChangedAt && owner.passwordChangedAt.getTime() > challenge.iat) ||
      owner.failedLogins - challenge.failedAtStart >= OWNER_AUTH.challengeAttempts
    ) {
      throw challengeExpired();
    }
    const factor = input.code ? { code: input.code } : { recovery_code: input.recovery_code };
    if (!(await this.ownerAuth.checkSecondFactor(owner, factor, ctx))) throw invalidCode();
    return this.ticketFor(device, owner, challenge.via, challenge.email);
  }

  /**
   * Makes a one-time code for a café whose owner can't sign in any other way (no owner-portal
   * password, no confirmed café email). A new code stops the café's earlier unused ones.
   */
  async createSupportCode(storeId: string, adminId: string, ip: string | null) {
    const store = await this.db.query.stores.findFirst({ where: eq(stores.id, storeId) });
    if (!store || store.status === 'deleted') {
      throw new NotFoundException({ error: 'store_not_found' });
    }
    const now = new Date();
    const expiresAt = new Date(now.getTime() + POS_RECOVERY.supportCodeHours * 60 * MINUTE);
    for (let attempt = 0; ; attempt++) {
      const key = Array.from(
        { length: 8 },
        () => SUPPORT_CODE_ALPHABET[randomInt(SUPPORT_CODE_ALPHABET.length)],
      ).join('');
      try {
        await this.db.transaction(async (tx) => {
          // One code at a time per café, so two at once can't both stay live.
          const [locked] = await tx
            .select({ status: stores.status })
            .from(stores)
            .where(eq(stores.id, store.id))
            .for('update');
          if (!locked || locked.status === 'deleted') {
            throw new NotFoundException({ error: 'store_not_found' });
          }
          await tx
            .update(storeRecoveryCodes)
            .set({ expiresAt: now })
            .where(
              and(
                eq(storeRecoveryCodes.storeId, store.id),
                isNull(storeRecoveryCodes.usedAt),
                gt(storeRecoveryCodes.expiresAt, now),
              ),
            );
          await tx.insert(storeRecoveryCodes).values({
            storeId: store.id,
            codeHash: this.supportCodeHash(key),
            createdByAdmin: adminId,
            expiresAt,
          });
          await writeAudit(tx, {
            adminId,
            action: 'store.recovery_code_created',
            targetType: 'store',
            targetId: store.id,
            details: { expires_at: expiresAt.toISOString() },
            ip,
          });
        });
      } catch (err) {
        if (isUniqueViolation(err) && attempt < 3) continue;
        throw err;
      }
      return {
        code: `RV-${key.slice(0, 4)}-${key.slice(4)}`,
        expires_at: expiresAt.toISOString(),
      };
    }
  }

  /** Trades a code from support for its café; it works once, on the first POS that sends it. */
  async supportCodeSignIn(device: PosDevice, code: string): Promise<RecoverySignIn> {
    const key = normalizeSupportCode(code);
    if (!key) throw invalidCode();
    const now = new Date();
    const [pending] = await this.db
      .select({ id: storeRecoveryCodes.id, storeId: storeRecoveryCodes.storeId })
      .from(storeRecoveryCodes)
      .innerJoin(stores, eq(stores.id, storeRecoveryCodes.storeId))
      .where(
        and(
          eq(storeRecoveryCodes.codeHash, this.supportCodeHash(key)),
          isNull(storeRecoveryCodes.usedAt),
          gt(storeRecoveryCodes.expiresAt, now),
          ne(stores.status, 'deleted'),
        ),
      )
      .limit(1);
    if (!pending) throw invalidCode();
    const used = await this.db
      .update(storeRecoveryCodes)
      .set({ usedAt: now, usedByDevice: device.id })
      .where(and(eq(storeRecoveryCodes.id, pending.id), isNull(storeRecoveryCodes.usedAt)))
      .returning({ id: storeRecoveryCodes.id });
    if (used.length === 0) throw invalidCode();
    return this.ticketFor(device, null, 'support_code', null, [pending.storeId]);
  }

  async recover(device: PosDevice, input: PosRecover, ctx: RequestContext) {
    const ticket = this.open<Ticket>(input.ticket, 'ticket');
    if (!ticket || ticket.deviceId !== device.id || ticket.exp < Date.now()) throw ticketExpired();
    if (!ticket.storeIds.includes(input.store_id)) {
      throw new NotFoundException({ error: 'store_not_found' });
    }
    const target = await this.db.query.stores.findFirst({ where: eq(stores.id, input.store_id) });
    if (!target || target.status === 'deleted') {
      throw new NotFoundException({ error: 'store_not_found' });
    }
    const answer = (retired: string | null, removed: string | null) => ({
      store_id: target.id,
      store_code: storeCode(target.id),
      store_name: target.name,
      retired_device_id: retired,
      removed_store_id: removed,
    });
    // Asking again after a dropped connection: the POS is already in this café.
    if (device.storeId === target.id) return answer(null, null);

    let retire: string | null = null;
    if (input.mode === 'replace') {
      const others = await this.db
        .select({ id: posDevices.id })
        .from(posDevices)
        .where(
          and(
            eq(posDevices.storeId, target.id),
            ne(posDevices.id, device.id),
            isNull(posDevices.revokedAt),
          ),
        );
      if (input.replace_device_id) {
        if (!others.some((d) => d.id === input.replace_device_id)) {
          throw new NotFoundException({ error: 'retire_device_not_found' });
        }
        retire = input.replace_device_id;
      } else if (others.length === 1) {
        retire = others[0].id;
      } else if (others.length > 1) {
        throw new BadRequestException({ error: 'choose_computer' });
      }
    }

    const result = await this.moves.move({
      deviceId: device.id,
      targetStoreId: target.id,
      retireDeviceId: retire,
      machineIdHash: input.machine_id_hash,
    });
    await writeAudit(this.db, {
      adminId: null,
      action: 'store.pos_recovered',
      targetType: 'store',
      targetId: target.id,
      details: {
        device_id: device.id,
        mode: input.mode,
        via: ticket.via,
        email: ticket.email,
        owner_id: ticket.ownerId,
        retired_device_id: result.retired_device_id,
        removed_store_id: result.removed_store_id,
      },
      ip: ctx.ip,
    });
    if (ticket.ownerId) await recordEvent(this.db, ticket.ownerId, 'owner.pos_recovered', ctx);
    for (const to of await this.ownerEmails(target.id, ticket.email)) {
      this.email.queue(recoveryEmails.recovered(to, target.name, device.deviceName));
    }
    return answer(result.retired_device_id, result.removed_store_id);
  }

  /**
   * Keeps the store this POS registered as a new outlet: the person who signed in becomes its
   * primary owner, and it may share the customer book of one of their cafés.
   */
  async newOutlet(device: PosDevice, input: PosRecoverNewOutlet, ctx: RequestContext) {
    const ticket = this.open<Ticket>(input.ticket, 'ticket');
    if (!ticket || ticket.deviceId !== device.id || ticket.exp < Date.now()) throw ticketExpired();
    if (!ticket.ownerId) throw new ForbiddenException({ error: 'owner_account_required' });
    const ownerId = ticket.ownerId;
    const shareWith = input.share_customers_with ?? null;
    if (shareWith && !ticket.storeIds.includes(shareWith)) {
      throw new NotFoundException({ error: 'store_not_found' });
    }
    // Joined one of the person's cafés since signing in: it is not a new outlet any more.
    if (ticket.storeIds.includes(device.storeId)) {
      throw new ConflictException({ error: 'already_connected' });
    }
    const owner = await this.db.query.owners.findFirst({ where: eq(owners.id, ownerId) });
    if (!owner || owner.status !== 'active') throw ticketExpired();

    const { store, joined } = await this.db.transaction(async (tx) => {
      const [store] = await tx
        .select()
        .from(stores)
        .where(eq(stores.id, device.storeId))
        .for('update');
      if (!store || store.status === 'deleted') {
        throw new NotFoundException({ error: 'store_not_found' });
      }
      const members = await tx
        .select({
          ownerId: storeMembers.ownerId,
          role: storeMembers.role,
          isPrimary: storeMembers.isPrimary,
        })
        .from(storeMembers)
        .where(eq(storeMembers.storeId, store.id));
      if (members.some((m) => m.ownerId !== ownerId)) {
        throw new ConflictException({ error: 'store_has_owner' });
      }
      // Asking again after a dropped connection: the person is already its primary owner.
      const [mine] = members;
      if (mine?.role === 'owner' && mine.isPrimary) return { store, joined: false };
      // A manager of this store (an admin can link one) becomes its primary owner.
      await tx
        .insert(storeMembers)
        .values({ storeId: store.id, ownerId, role: 'owner', isPrimary: true })
        .onConflictDoUpdate({
          target: [storeMembers.storeId, storeMembers.ownerId],
          set: { role: 'owner', isPrimary: true },
        });
      return { store, joined: true };
    });

    let shared = false;
    if (shareWith) {
      try {
        await this.customers.join(ownerId, [shareWith, store.id]);
        shared = true;
      } catch {
        // Not fatal: the owner can share customers later from the owner portal.
      }
    }
    if (joined) {
      await writeAudit(this.db, {
        adminId: null,
        action: 'store.outlet_opened',
        targetType: 'store',
        targetId: store.id,
        details: {
          device_id: device.id,
          via: ticket.via,
          email: ticket.email,
          owner_id: ownerId,
          customers_shared_with: shared ? shareWith : null,
        },
        ip: ctx.ip,
      });
      await recordEvent(this.db, ownerId, 'owner.outlet_opened', ctx);
      this.email.queue(recoveryEmails.outletOpened(owner.email, device.deviceName));
    }
    return { store_id: store.id, store_code: storeCode(store.id), customers_shared: shared };
  }

  private async challengeFor(
    device: PosDevice,
    owner: OwnerRow,
    via: Proof,
    email: string,
  ): Promise<RecoverySignIn> {
    const challenge: Challenge = {
      kind: 'challenge',
      deviceId: device.id,
      ownerId: owner.id,
      via,
      email,
      exp: Date.now() + OWNER_AUTH.challengeMinutes * MINUTE,
      iat: Date.now(),
      failedAtStart: owner.failedLogins,
    };
    return { status: '2fa_required', challenge: this.seal(challenge) };
  }

  /**
   * The cafés the person may recover: those they own in the owner portal, those whose confirmed
   * email they proved, and the café a support code is for. Never this POS's own new store.
   */
  private async ticketFor(
    device: PosDevice,
    owner: OwnerRow | null,
    via: Proof,
    email: string | null,
    codeStoreIds: string[] = [],
  ): Promise<RecoverySignIn> {
    const ids = new Set<string>(codeStoreIds);
    const owned = new Set<string>();
    if (owner) {
      const rows = await this.db
        .select({ id: storeMembers.storeId })
        .from(storeMembers)
        .innerJoin(stores, eq(stores.id, storeMembers.storeId))
        .where(
          and(
            eq(storeMembers.ownerId, owner.id),
            eq(storeMembers.role, 'owner'),
            ne(stores.status, 'deleted'),
          ),
        );
      for (const row of rows) {
        ids.add(row.id);
        owned.add(row.id);
      }
    }
    if (via === 'email' && email) {
      for (const id of await this.verifiedStoreIds(email)) ids.add(id);
    }
    ids.delete(device.storeId);

    const storeIds = [...ids];
    const exp = Date.now() + POS_RECOVERY.ticketMinutes * MINUTE;
    const ticket: Ticket = {
      kind: 'ticket',
      deviceId: device.id,
      ownerId: owner?.id ?? null,
      via,
      email,
      storeIds,
      exp,
    };
    return {
      status: 'ok',
      ticket: this.seal(ticket),
      expires_at: new Date(exp).toISOString(),
      owner_account: owner !== null,
      cafes: await this.cafes(storeIds, owned),
    };
  }

  private async cafes(storeIds: string[], owned: Set<string>): Promise<RecoveryCafe[]> {
    if (storeIds.length === 0) return [];
    const [rows, computers, licences, backups] = await Promise.all([
      this.db
        .select({ id: stores.id, name: stores.name, address: stores.address })
        .from(stores)
        .where(inArray(stores.id, storeIds)),
      this.db
        .select({
          id: posDevices.id,
          storeId: posDevices.storeId,
          name: posDevices.deviceName,
          platform: posDevices.platform,
          lastSeen: deviceLastSeen,
        })
        .from(posDevices)
        .where(and(inArray(posDevices.storeId, storeIds), isNull(posDevices.revokedAt)))
        .orderBy(sql`${deviceLastSeen} desc nulls last`),
      this.db
        .select({
          storeId: subscriptions.storeId,
          status: subscriptions.status,
          planName: plans.name,
          endsAt: sql<Date | null>`coalesce(${subscriptions.currentPeriodEnd}, ${subscriptions.trialEndsAt})`,
          createdAt: subscriptions.createdAt,
        })
        .from(subscriptions)
        .leftJoin(plans, eq(plans.id, subscriptions.planId))
        .where(
          and(
            inArray(subscriptions.storeId, storeIds),
            inArray(subscriptions.status, [...CURRENT_SUBSCRIPTION_STATUSES]),
          ),
        )
        .orderBy(desc(subscriptions.createdAt)),
      this.db
        .select({
          storeId: posBackupFiles.storeId,
          n: sql<number>`count(*)::int`,
          latest: sql<Date | null>`max(${posBackupFiles.backupCreatedAt})`,
        })
        .from(posBackupFiles)
        .where(and(inArray(posBackupFiles.storeId, storeIds), eq(posBackupFiles.status, 'ready')))
        .groupBy(posBackupFiles.storeId),
    ]);
    const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
    return rows
      .map((store) => {
        const own = computers.filter((c) => c.storeId === store.id);
        const licence = licences.find((l) => l.storeId === store.id);
        const backup = backups.find((b) => b.storeId === store.id);
        return {
          store_id: store.id,
          store_code: storeCode(store.id),
          name: store.name,
          address: store.address,
          licence: licence
            ? { status: licence.status, plan_name: licence.planName, ends_at: iso(licence.endsAt) }
            : null,
          last_seen_at: iso(own[0]?.lastSeen ?? null),
          computers: own.map((c) => ({
            id: c.id,
            name: c.name,
            platform: c.platform,
            last_seen_at: iso(c.lastSeen),
            online: isOnline(c.lastSeen),
          })),
          backups: backup?.n ?? 0,
          latest_backup_at: iso(backup?.latest ?? null),
          owned: owned.has(store.id),
        };
      })
      .sort((a, b) => (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? ''));
  }

  private activeOwner(email: string): Promise<OwnerRow | null> {
    return this.db.query.owners
      .findFirst({ where: and(eq(owners.email, email), eq(owners.status, 'active')) })
      .then((o) => o ?? null);
  }

  /** Live cafés whose current email is this address and was confirmed from its inbox. */
  private async verifiedStoreIds(email: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: stores.id })
      .from(stores)
      .innerJoin(storeEmailVerifications, eq(storeEmailVerifications.storeId, stores.id))
      .where(
        and(
          eq(stores.email, email),
          eq(storeEmailVerifications.verifiedAddress, email),
          sql`${storeEmailVerifications.verifiedAt} is not null`,
          ne(stores.status, 'deleted'),
        ),
      );
    return rows.map((r) => r.id);
  }

  /** The café's owners and the address that signed in, told a computer joined the café. */
  private async ownerEmails(storeId: string, signedInWith: string | null): Promise<string[]> {
    const rows = await this.db
      .select({ email: owners.email })
      .from(storeMembers)
      .innerJoin(owners, eq(owners.id, storeMembers.ownerId))
      .where(
        and(
          eq(storeMembers.storeId, storeId),
          eq(storeMembers.role, 'owner'),
          eq(owners.status, 'active'),
        ),
      );
    const all = new Map<string, string>();
    for (const to of [signedInWith, ...rows.map((r) => r.email)]) {
      if (to) all.set(to.toLowerCase(), to);
    }
    return [...all.values()];
  }

  private codeHash(email: string, code: string): Buffer {
    return this.crypto.sha256(`pos-recovery:${email.toLowerCase()}:${code}`);
  }

  private supportCodeHash(key: string): Buffer {
    return this.crypto.sha256(`store-recovery:${key}`);
  }

  /** Recovery tokens sit under their own key, so an owner-portal challenge is never accepted. */
  private seal(value: Ticket | Challenge): string {
    return this.crypto.encrypt(JSON.stringify({ posRecovery: value })).toString('base64url');
  }

  private open<T extends Ticket | Challenge>(token: string, kind: T['kind']): T | null {
    try {
      const parsed = JSON.parse(this.crypto.decrypt(Buffer.from(token, 'base64url')).toString());
      const value = parsed?.posRecovery as T | undefined;
      return value?.kind === kind ? value : null;
    } catch {
      return null;
    }
  }
}

const recoveryEmails = {
  code: (to: string, code: string) =>
    message(to, `${code} is your Restrovia sign-in code`, [
      `Use this code to sign in on Restrovia POS and bring your café back: ${code}`,
      `It works for ${POS_RECOVERY.codeMinutes} minutes, once.`,
      'If you didn’t ask for it, you can ignore this email. Nobody can use it without this inbox.',
    ]),
  outletOpened: (to: string, computer: string | null) =>
    message(to, 'A new outlet was added to your Restrovia account', [
      `Restrovia POS on ${computer || 'a computer'} signed in with your account and is being set up as a new outlet. It shows in your owner portal with the name chosen at setup.`,
      'If this wasn’t you, contact Restrovia support right away.',
    ]),
  recovered: (to: string, storeName: string, computer: string | null) =>
    message(to, `A computer was connected to ${storeName || 'your café'}`, [
      `Restrovia POS on ${computer || 'a computer'} signed in and was connected to ${storeName || 'your café'}. It now uses the café’s plan and backups.`,
      'If this wasn’t you, contact Restrovia support right away.',
    ]),
};
