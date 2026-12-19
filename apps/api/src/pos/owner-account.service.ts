import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, count, desc, eq, gt, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { OWNER_AUTH } from '@restrovia/shared';
import { CryptoService } from '../crypto/crypto.service.js';
import { DB, type Database } from '../db/database.module.js';
import { ownerInvites, storeMembers, stores } from '../db/schema/index.js';
import { EmailService } from '../email/email.service.js';
import { OwnerAuthService } from '../owner/owner-auth.service.js';
import { ownerEmails } from '../owner/owner-emails.js';
import type { Tx } from '../owner/owner-sessions.js';
import { DAILY_INVITES, RESEND_GAP_MS } from '../owner-team/team.service.js';

const DAY_MS = 86_400_000;

/** Whether a café has an owner account yet, as the POS Settings show it. */
export type OwnerAccount = {
  status: 'active' | 'invited' | 'none';
  /** The address the open invite went to. */
  email: string | null;
  sent_at: string | null;
  expires_at: string | null;
};

const openOwnerInvite = (storeId: string) =>
  and(
    eq(ownerInvites.storeId, storeId),
    eq(ownerInvites.role, 'owner'),
    isNull(ownerInvites.acceptedAt),
    isNull(ownerInvites.cancelledAt),
  );

/**
 * The owner invite a café's POS sends to the café's email: at sign up, and again from POS Settings
 * while the café has no owner. Accepting it makes that person the café's owner, so a later
 * reinstall can sign in to get the café back.
 */
@Injectable()
export class OwnerAccountService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly crypto: CryptoService,
    private readonly email: EmailService,
    private readonly auth: OwnerAuthService,
  ) {}

  async status(storeId: string): Promise<OwnerAccount> {
    if (await this.hasOwner(this.db, storeId)) {
      return { status: 'active', email: null, sent_at: null, expires_at: null };
    }
    const [invite] = await this.db
      .select()
      .from(ownerInvites)
      .where(and(openOwnerInvite(storeId), gt(ownerInvites.expiresAt, new Date())))
      .orderBy(desc(ownerInvites.createdAt))
      .limit(1);
    if (!invite) return { status: 'none', email: null, sent_at: null, expires_at: null };
    return {
      status: 'invited',
      email: invite.email,
      sent_at: invite.sentAt.toISOString(),
      expires_at: invite.expiresAt.toISOString(),
    };
  }

  /** Emails a new invite; an earlier one stops working. */
  async invite(storeId: string): Promise<OwnerAccount> {
    const token = this.crypto.randomToken(32);
    const sent = await this.db.transaction(async (tx) => {
      const [store] = await tx.select().from(stores).where(eq(stores.id, storeId)).for('update');
      if (!store || store.status === 'deleted') {
        throw new NotFoundException({ error: 'unknown_store' });
      }
      if (await this.hasOwner(tx, storeId)) throw new ConflictException({ error: 'owner_exists' });
      const email = store.email?.trim() ?? '';
      if (!z.email().safeParse(email).success) {
        throw new BadRequestException({ error: 'store_email_missing' });
      }

      const [latest] = await tx
        .select({ sentAt: ownerInvites.sentAt })
        .from(ownerInvites)
        .where(and(eq(ownerInvites.storeId, storeId), eq(ownerInvites.role, 'owner')))
        .orderBy(desc(ownerInvites.sentAt))
        .limit(1);
      if (latest && Date.now() - latest.sentAt.getTime() < RESEND_GAP_MS) {
        throw new HttpException({ error: 'resend_too_soon' }, HttpStatus.TOO_MANY_REQUESTS);
      }
      const [recent] = await tx
        .select({ n: count() })
        .from(ownerInvites)
        .where(
          and(
            eq(ownerInvites.storeId, storeId),
            eq(ownerInvites.role, 'owner'),
            gt(ownerInvites.createdAt, new Date(Date.now() - DAY_MS)),
          ),
        );
      if ((recent?.n ?? 0) >= DAILY_INVITES) {
        throw new HttpException({ error: 'invite_limit' }, HttpStatus.TOO_MANY_REQUESTS);
      }

      // One open invite per address: the earlier owner invite, or a stale one to this address.
      await tx
        .update(ownerInvites)
        .set({ cancelledAt: new Date() })
        .where(
          and(
            eq(ownerInvites.storeId, storeId),
            isNull(ownerInvites.acceptedAt),
            isNull(ownerInvites.cancelledAt),
            or(eq(ownerInvites.role, 'owner'), eq(ownerInvites.email, email)),
          ),
        );
      await tx.insert(ownerInvites).values({
        storeId,
        email,
        role: 'owner',
        invitedBy: null,
        tokenHash: this.crypto.sha256(token),
        expiresAt: new Date(Date.now() + OWNER_AUTH.inviteDays * DAY_MS),
      });
      return { email, storeName: store.name };
    });
    this.email.queue(
      ownerEmails.ownerInvite(
        sent.email,
        sent.storeName,
        `${this.auth.appUrl}/join?token=${token}`,
      ),
    );
    return this.status(storeId);
  }

  private async hasOwner(tx: Tx | Database, storeId: string): Promise<boolean> {
    const [owner] = await tx
      .select({ ownerId: storeMembers.ownerId })
      .from(storeMembers)
      .where(and(eq(storeMembers.storeId, storeId), eq(storeMembers.role, 'owner')))
      .limit(1);
    return !!owner;
  }
}
