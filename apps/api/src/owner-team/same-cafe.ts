import { ConflictException, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../admin/audit.js';
import { recordEvent, type RequestContext, type Tx } from '../owner/owner-sessions.js';
import { sameCafe, type StoreMergeService } from '../pos/store-merge.service.js';

/** The answer to "Is this My Cafe on a new computer?", sent again with the code or the invite. */
export const sameCafeAnswer = {
  move_into_store_id: z.uuid().optional(),
  separate: z.boolean().optional(),
};
export type SameCafeAnswer = { move_into_store_id?: string; separate?: boolean };

export type OwnedCafe = {
  store_id: string;
  name: string;
  address: string | null;
  last_seen_at: string | null;
};

/**
 * The live cafés `ownerId` owns that look like the store `storeId` (the same email, phone, name and
 * address, or name, or the café its POS data came from), while no one owns that store yet.
 */
export async function ownedLookalikes(
  tx: Tx,
  ownerId: string,
  storeId: string,
): Promise<OwnedCafe[]> {
  const { rows } = await tx.execute<OwnedCafe>(sql`
    select s.id as store_id, s.name, s.address,
      (select max(greatest(d.last_heartbeat_at, d.last_licence_at)) from pos_devices d
        where d.store_id = s.id and d.revoked_at is null) as last_seen_at
    from stores n
    join store_members m on m.owner_id = ${ownerId} and m.role = 'owner'
    join stores s on s.id = m.store_id
    where n.id = ${storeId} and s.id <> n.id and s.status <> 'deleted'
      and not exists (select 1 from store_members o where o.store_id = n.id and o.role = 'owner')
      and (${sameCafe('n', 's')} or n.suggested_store_id = s.id
        or (btrim(n.name) <> '' and lower(btrim(s.name)) = lower(btrim(n.name))))
    order by s.created_at`);
  return rows;
}

/**
 * Asks the question, or reads its answer: the café to move the store into, or null to add the store
 * as it is. Asking throws `same_cafe` (409) with the owner's look-alike cafés.
 */
export async function sameCafeChoice(
  tx: Tx,
  ownerId: string,
  store: { id: string; name: string },
  answer: SameCafeAnswer,
): Promise<OwnedCafe | null> {
  if (answer.separate) return null;
  const cafes = await ownedLookalikes(tx, ownerId, store.id);
  if (answer.move_into_store_id) {
    const cafe = cafes.find((c) => c.store_id === answer.move_into_store_id);
    if (!cafe) throw new NotFoundException({ error: 'cafe_not_found' });
    return cafe;
  }
  if (cafes.length > 0) {
    throw new ConflictException({
      error: 'same_cafe',
      store: { id: store.id, name: store.name },
      cafes,
    });
  }
  return null;
}

/** Moves the store into the owner's café with the admin merge, audited for that owner. */
export async function moveIntoCafe(
  tx: Tx,
  merges: StoreMergeService,
  ownerId: string,
  storeId: string,
  cafeId: string,
  via: 'pos_code' | 'invite',
  ctx: RequestContext,
): Promise<void> {
  const { details } = await merges.merge(tx, storeId, cafeId);
  await writeAudit(tx, {
    adminId: null,
    action: 'store.merged',
    targetType: 'store',
    targetId: storeId,
    details: { ...details, owner_id: ownerId, via },
    ip: ctx.ip,
  });
  await recordEvent(tx, ownerId, 'owner.cafe_moved_in', ctx);
}
