import { eq, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../db/database.module.js';
import { brands, customerProfiles, storeCustomers, stores } from '../db/schema/index.js';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Db = Tx | Database;

/** The store's brand, creating one named after the store the first time. */
export async function ensureBrand(tx: Tx, storeId: string): Promise<string> {
  const [store] = await tx
    .select({ brandId: stores.brandId, name: stores.name })
    .from(stores)
    .where(eq(stores.id, storeId))
    .for('update');
  if (store.brandId) return store.brandId;
  const [brand] = await tx.insert(brands).values({ name: store.name }).returning({ id: brands.id });
  await tx.update(stores).set({ brandId: brand.id }).where(eq(stores.id, storeId));
  return brand.id;
}

/** The brand's profile for this phone, created if needed. */
export async function profileForPhone(tx: Tx, brandId: string, phone: string): Promise<string> {
  const [profile] = await tx
    .insert(customerProfiles)
    .values({ brandId, phoneE164: phone })
    .onConflictDoUpdate({
      target: [customerProfiles.brandId, customerProfiles.phoneE164],
      targetWhere: sql`${customerProfiles.phoneE164} is not null`,
      set: { updatedAt: sql`now()` },
    })
    .returning({ id: customerProfiles.id });
  return profile.id;
}

/** A new profile with no phone, for one customer of its own. */
export async function newLoneProfile(tx: Tx, brandId: string): Promise<string> {
  const [profile] = await tx
    .insert(customerProfiles)
    .values({ brandId, phoneE164: null })
    .returning({ id: customerProfiles.id });
  return profile.id;
}

/**
 * Rebuilds the totals of these profiles from their store customers. Customers left on a merged
 * store are skipped: the store it went into has them from the same POS.
 */
export async function recomputeProfiles(tx: Db, profileIds: string[]): Promise<void> {
  if (profileIds.length === 0) return;
  const ids = sql.join(
    [...new Set(profileIds)].sort().map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  await tx.execute(sql`
    update customer_profiles p set
      display_name = coalesce(a.display_name, ''),
      outlets_count = a.outlets,
      visit_count = a.visits,
      currency = a.currency,
      total_spend = a.spend,
      first_visit_at = a.first_visit,
      last_visit_at = a.last_visit,
      updated_at = now()
    from (
      select p2.id, x.*
      from customer_profiles p2
      left join lateral (
        select
          (array_agg(sc.name order by sc.last_visit_at desc nulls last,
                                     sc.pos_updated_at desc nulls last)
            filter (where sc.name <> '' and sc.erased_at is null))[1] as display_name,
          count(distinct sc.store_id)::int as outlets,
          coalesce(sum(sc.visit_count), 0)::int as visits,
          case when count(distinct st.currency) <= 1 then max(st.currency) end as currency,
          case when count(distinct st.currency) <= 1
            then coalesce(sum(sc.total_spend), 0) end as spend,
          min(sc.first_visit_at) as first_visit,
          max(sc.last_visit_at) as last_visit
        from store_customers sc
        join stores st on st.id = sc.store_id
        where sc.profile_id = p2.id and st.merged_into_store_id is null
      ) x on true
      where p2.id in (${ids})
    ) a
    where p.id = a.id
  `);
}

/**
 * Links every customer of a store to profiles of `brandId`: by phone where there is one, else its
 * own profile moved into the brand. Owner merges and splits of these customers are reset, because
 * they were decisions about the old brand. Recomputes every profile touched.
 */
export async function relinkStore(tx: Tx, storeId: string, brandId: string): Promise<void> {
  await recomputeProfiles(tx, await relinkCustomers(tx, sql`sc.store_id = ${storeId}`, brandId));
}

/** The customers of `from` a merge into `to` moves: all but those `to` has from the same POS. */
const toMove = (from: string, to: string) => sql`sc.store_id = ${from} and not exists (
  select 1 from store_customers t
  where t.store_id = ${to} and t.source_db_id = sc.source_db_id
    and t.pos_customer_id = sc.pos_customer_id)`;

/** How many customers of `from` a merge into `to` would move, and how many would stay. */
export async function customersToMove(
  tx: Db,
  from: string,
  to: string,
): Promise<{ moving: number; staying: number }> {
  const {
    rows: [counts],
  } = await tx.execute<{ total: number; moving: number }>(sql`
    select count(*)::int as total, (count(*) filter (where ${toMove(from, to)}))::int as moving
    from store_customers sc where sc.store_id = ${from}
  `);
  return { moving: counts.moving, staying: counts.total - counts.moving };
}

/**
 * For a store merge: moves the customers of `from` to `to`, into the brand of `to` as
 * `relinkStore` does. A customer `to` already has from the same POS database stays where it is:
 * that POS sends every customer again once it has moved.
 */
export async function moveStoreCustomers(
  tx: Tx,
  from: string,
  to: string,
): Promise<{ moved: number; stayed: number }> {
  const { moving, staying } = await customersToMove(tx, from, to);
  if (moving > 0) {
    const scope = toMove(from, to);
    const [source] = await tx
      .select({ brandId: stores.brandId })
      .from(stores)
      .where(eq(stores.id, from));
    const brandId = await ensureBrand(tx, to);
    const touched =
      source?.brandId === brandId
        ? await profilesOf(tx, scope)
        : await relinkCustomers(tx, scope, brandId);
    await tx.execute(sql`update store_customers sc set store_id = ${to} where ${scope}`);
    await recomputeProfiles(tx, touched);
  }
  await tx.execute(sql`
    update customer_sync_sources s set store_id = ${to}
    where s.store_id = ${from} and not exists (
      select 1 from customer_sync_sources t
      where t.store_id = ${to} and t.source_db_id = s.source_db_id)
  `);
  return { moved: moving, stayed: staying };
}

/** Rebuilds the profiles of a store's customers, after it is merged or restored. */
export async function recountStoreCustomers(tx: Tx, storeId: string): Promise<void> {
  await recomputeProfiles(tx, await profilesOf(tx, sql`sc.store_id = ${storeId}`));
}

async function profilesOf(tx: Tx, scope: SQL): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(
    sql`select distinct sc.profile_id as id from store_customers sc where ${scope}`,
  );
  return rows.map((r) => r.id);
}

/**
 * Links the store customers `scope` picks (a condition on `sc`) to profiles of `brandId`, and
 * returns every profile they were or are now linked to.
 */
async function relinkCustomers(tx: Tx, scope: SQL, brandId: string): Promise<string[]> {
  const before = await profilesOf(tx, scope);
  await tx.execute(sql`
    insert into customer_profiles (brand_id, phone_e164)
    select distinct ${brandId}::uuid, sc.phone_e164 from store_customers sc
    where ${scope} and sc.phone_e164 is not null
    on conflict (brand_id, phone_e164) where phone_e164 is not null do nothing
  `);
  await tx.execute(sql`
    update store_customers sc set profile_id = p.id, profile_locked = false
    from customer_profiles p
    where ${scope} and sc.phone_e164 is not null
      and p.brand_id = ${brandId} and p.phone_e164 = sc.phone_e164
  `);
  // A customer without a phone has a profile of its own; the profile moves with it.
  const lone = await tx.execute<{ id: string; profile_id: string; shared: boolean }>(sql`
    select sc.id, sc.profile_id,
      (select count(*) from store_customers o where o.profile_id = sc.profile_id) > 1 as shared
    from store_customers sc
    where ${scope} and sc.phone_e164 is null
  `);
  for (const row of lone.rows) {
    if (row.shared) {
      const profileId = await newLoneProfile(tx, brandId);
      await tx
        .update(storeCustomers)
        .set({ profileId, profileLocked: false })
        .where(eq(storeCustomers.id, row.id));
    } else {
      await tx
        .update(customerProfiles)
        .set({ brandId, phoneE164: null, updatedAt: sql`now()` })
        .where(eq(customerProfiles.id, row.profile_id));
      await tx
        .update(storeCustomers)
        .set({ profileLocked: false })
        .where(eq(storeCustomers.id, row.id));
    }
  }
  return [...before, ...(await profilesOf(tx, scope))];
}
