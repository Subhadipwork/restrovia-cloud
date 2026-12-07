import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import type { StoreMemberRole } from '@restrovia/shared';
import {
  ensureBrand,
  newLoneProfile,
  recomputeProfiles,
  relinkStore,
  type Tx,
} from '../customers/profiles.js';
import { DB, type Database } from '../db/database.module.js';
import {
  brands,
  customerAuditLog,
  customerProfiles,
  storeCustomers,
  storeMembers,
  stores,
  type StoreLoyaltyCard,
} from '../db/schema/index.js';
import { LicensingService } from '../pos/licensing.service.js';
import type { StoreRow } from '../owner-stores/store-member.guard.js';
import { toCsv } from '../owner-reports/report-csv.js';
import {
  CUSTOMERS_PAGE_SIZE,
  type CustomerListQuery,
  maskEmail,
  maskPhone,
  searchWhere,
  segmentWhere,
  sortBy,
} from './customer-query.js';

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
const brandNotFound = () => new NotFoundException({ error: 'brand_not_found' });
const customerNotFound = () => new NotFoundException({ error: 'customer_not_found' });

type StoreCustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  visit_count: number;
  total_spend: string;
  first_visit_at: Date | null;
  last_visit_at: Date | null;
  loyalty_points: string;
  loyalty_card: StoreLoyaltyCard | null;
  tags: Record<string, number>;
  top_items: string[];
  is_active: boolean;
  removed_on_pos_at: Date | null;
  erased_at: Date | null;
  profile_id: string;
  outlets_count: number;
  total: number;
};

/**
 * The owner portal's customer book. A store's list is open to its owners and managers (managers
 * see masked phones and emails). A brand's list joins every outlet of the brand and is open only
 * to someone who owns every one of them, so no one sees an outlet's customers they couldn't see
 * on that outlet. Customers are never deleted here; erasing blanks the personal fields.
 */
@Injectable()
export class OwnerCustomersService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly licensing: LicensingService,
  ) {}

  private storeRowView(r: StoreCustomerRow, role: StoreMemberRole) {
    const masked = role !== 'owner';
    return {
      id: r.id,
      name: r.name,
      phone: masked ? maskPhone(r.phone) : r.phone,
      email: masked ? maskEmail(r.email) : r.email,
      visit_count: r.visit_count,
      total_spend: r.total_spend,
      first_visit_at: iso(r.first_visit_at),
      last_visit_at: iso(r.last_visit_at),
      loyalty_points: r.loyalty_points,
      loyalty_card: r.loyalty_card ?? null,
      tags: Object.entries(r.tags ?? {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([tag]) => tag),
      top_items: r.top_items ?? [],
      is_active: r.is_active,
      removed_on_pos_at: iso(r.removed_on_pos_at),
      erased: Boolean(r.erased_at),
      outlets_count: r.outlets_count,
    };
  }

  private removedWhere(removed: CustomerListQuery['removed']): SQL {
    if (removed === 'only') return sql`t.removed_on_pos_at is not null`;
    if (removed === 'include') return sql`true`;
    return sql`t.removed_on_pos_at is null`;
  }

  /** Whether customer sync runs for the store, and when each POS last sent customers. */
  private async syncStatus(storeId: string) {
    const [state, sources] = await Promise.all([
      this.licensing.stateFor(storeId),
      this.db.execute<{ device_name: string | null; last_batch_at: Date }>(sql`
        select d.device_name, s.last_batch_at from customer_sync_sources s
        left join pos_devices d on d.id = s.device_id
        where s.store_id = ${storeId} order by s.last_batch_at desc`),
    ]);
    return {
      addon: state.features.includes('customer_sync'),
      last_batch_at: iso(sources.rows[0]?.last_batch_at ?? null),
      sources: sources.rows.map((s) => ({
        device_name: s.device_name,
        last_batch_at: iso(s.last_batch_at),
      })),
    };
  }

  /** Customer totals and new customers in each of the last six months, in the store's time. */
  private async summary(scope: SQL, timeZone: string) {
    const [totals, months] = await Promise.all([
      this.db.execute<{ total: number; new_30d: number; returning: number }>(sql`
        select count(*)::int as total,
          (count(*) filter (where t.first_visit_at >= now() - interval '30 days'))::int as new_30d,
          (count(*) filter (where t.visit_count >= 2))::int as returning
        from (${scope}) t where t.removed_on_pos_at is null`),
      this.db.execute<{ month: string; new_customers: number }>(sql`
        with m as (
          select generate_series(
            date_trunc('month', now() at time zone ${timeZone}) - interval '5 months',
            date_trunc('month', now() at time zone ${timeZone}),
            interval '1 month') as month
        )
        select to_char(m.month, 'YYYY-MM') as month, count(t.*)::int as new_customers
        from m left join (${scope}) t
          on date_trunc('month', t.first_visit_at at time zone ${timeZone}) = m.month
        group by m.month order by m.month`),
    ]);
    const t = totals.rows[0] ?? { total: 0, new_30d: 0, returning: 0 };
    return {
      customers: t.total,
      new_last_30_days: t.new_30d,
      returning_share: t.total ? Math.round((t.returning / t.total) * 1000) / 10 : 0,
      new_by_month: months.rows,
    };
  }

  // ── One outlet ────────────────────────────────────────────────────────────

  private storeScope(storeId: string): SQL {
    return sql`select sc.*, p.outlets_count from store_customers sc
      join customer_profiles p on p.id = sc.profile_id where sc.store_id = ${storeId}`;
  }

  async storeList(store: StoreRow, role: StoreMemberRole, q: CustomerListQuery) {
    const scope = this.storeScope(store.id);
    const rows = await this.db.execute<StoreCustomerRow>(sql`
      select t.*, count(*) over ()::int as total from (${scope}) t
      where ${this.removedWhere(q.removed)} and ${searchWhere(q.q, sql`t.name`)}
        and ${segmentWhere(q.segment, scope)}
        and ${q.loyalty === 'members' ? sql`t.loyalty_card is not null` : sql`true`}
      order by ${sortBy(q.sort, sql`t.name`)}
      limit ${CUSTOMERS_PAGE_SIZE} offset ${(q.page - 1) * CUSTOMERS_PAGE_SIZE}`);
    const [summary, sync] = await Promise.all([
      this.summary(scope, store.timezone),
      this.syncStatus(store.id),
    ]);
    return {
      page: q.page,
      per_page: CUSTOMERS_PAGE_SIZE,
      total: rows.rows[0]?.total ?? 0,
      summary,
      sync,
      data: rows.rows.map((r) => this.storeRowView(r, role)),
    };
  }

  async storeDetail(store: StoreRow, role: StoreMemberRole, ownerId: string, customerId: string) {
    const rows = await this.db.execute<StoreCustomerRow>(sql`
      select t.*, 0 as total from (${this.storeScope(store.id)}) t where t.id = ${customerId}`);
    const row = rows.rows[0];
    if (!row) throw customerNotFound();
    const view = this.storeRowView(row, role);
    const brandId = store.brandId;
    const brandWide = brandId && (await this.ownsWholeBrand(ownerId, brandId));
    return {
      ...view,
      profile: brandWide ? await this.profileView(brandId, row.profile_id) : null,
    };
  }

  async storeCsv(store: StoreRow, ownerId: string): Promise<string> {
    const rows = await this.db.execute<StoreCustomerRow>(sql`
      select t.*, 0 as total from (${this.storeScope(store.id)}) t
      order by t.last_visit_at desc nulls last, t.id`);
    await this.audit(this.db, {
      action: 'export',
      ownerId,
      storeId: store.id,
      brandId: store.brandId,
      details: { scope: 'store', rows: rows.rows.length },
    });
    return customersCsv(
      [
        'Name',
        'Phone',
        'Email',
        'Visits',
        `Total spend (${store.currency ?? ''})`,
        'First visit',
        'Last visit',
        'Loyalty points',
        'Stamps',
        'Removed from POS',
      ],
      rows.rows.map((r) => [
        r.name,
        r.phone ?? '',
        r.email ?? '',
        r.visit_count,
        r.total_spend,
        iso(r.first_visit_at) ?? '',
        iso(r.last_visit_at) ?? '',
        r.loyalty_points,
        r.loyalty_card ? r.loyalty_card.stamps : '',
        r.removed_on_pos_at ? 'yes' : '',
      ]),
    );
  }

  /**
   * Blanks a customer's name, phone and email for good (a legal erasure request). The row and its
   * visits stay, so totals don't change; the POS sending the customer again can't bring them back.
   */
  async erase(store: StoreRow, ownerId: string, customerId: string) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(storeCustomers)
        .where(and(eq(storeCustomers.id, customerId), eq(storeCustomers.storeId, store.id)))
        .for('update');
      if (!row) throw customerNotFound();
      if (row.erasedAt) return { erased: true };
      const brandId = await ensureBrand(tx, store.id);
      const profileId = await newLoneProfile(tx, brandId);
      await tx
        .update(storeCustomers)
        .set({
          name: '',
          phone: null,
          phoneE164: null,
          email: null,
          erasedAt: sql`now()`,
          profileId,
          profileLocked: true,
        })
        .where(eq(storeCustomers.id, row.id));
      await recomputeProfiles(tx, [row.profileId, profileId]);
      await this.audit(tx, {
        action: 'erase',
        ownerId,
        storeId: store.id,
        brandId,
        details: { store_customer_id: row.id },
      });
      return { erased: true };
    });
  }

  // ── A brand (all outlets that share a customer book) ─────────────────────

  /** Stores of a brand, if this person owns every one of them. */
  private async brandStores(ownerId: string, brandId: string) {
    const rows = await this.db
      .select({ id: stores.id, name: stores.name, role: storeMembers.role })
      .from(stores)
      .leftJoin(
        storeMembers,
        and(eq(storeMembers.storeId, stores.id), eq(storeMembers.ownerId, ownerId)),
      )
      .where(and(eq(stores.brandId, brandId), ne(stores.status, 'deleted')));
    if (rows.length === 0 || rows.some((r) => r.role !== 'owner')) return null;
    return rows.map(({ id, name }) => ({ id, name }));
  }

  private async ownsWholeBrand(ownerId: string, brandId: string) {
    return Boolean(await this.brandStores(ownerId, brandId));
  }

  private async requireBrand(ownerId: string, brandId: string) {
    const list = await this.brandStores(ownerId, brandId);
    if (!list) throw brandNotFound();
    return list;
  }

  /** Brands whose whole customer book this person may see, and the cafés they own. */
  async brands(ownerId: string) {
    const owned = await this.db
      .select({ id: stores.id, name: stores.name, brandId: stores.brandId })
      .from(storeMembers)
      .innerJoin(stores, eq(stores.id, storeMembers.storeId))
      .where(
        and(
          eq(storeMembers.ownerId, ownerId),
          eq(storeMembers.role, 'owner'),
          ne(stores.status, 'deleted'),
        ),
      );
    const brandIds = [...new Set(owned.map((s) => s.brandId).filter((b): b is string => !!b))];
    const result = [];
    for (const brandId of brandIds) {
      const list = await this.brandStores(ownerId, brandId);
      if (!list) continue;
      const [brand] = await this.db.select().from(brands).where(eq(brands.id, brandId));
      const [{ n }] = await this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(customerProfiles)
        .where(and(eq(customerProfiles.brandId, brandId), sql`outlets_count > 0`));
      result.push({ id: brandId, name: brand?.name ?? '', stores: list, customers: n });
    }
    return {
      brands: result.sort((a, b) => b.stores.length - a.stores.length),
      owned_stores: owned.map((s) => ({ id: s.id, name: s.name, brand_id: s.brandId })),
    };
  }

  private brandScope(brandId: string): SQL {
    return sql`select p.*, p.display_name as name,
        exists (select 1 from store_customers x
          where x.profile_id = p.id and x.removed_on_pos_at is null) as on_pos
      from customer_profiles p where p.brand_id = ${brandId} and p.outlets_count > 0`;
  }

  async brandList(ownerId: string, brandId: string, q: CustomerListQuery) {
    await this.requireBrand(ownerId, brandId);
    const scope = this.brandScope(brandId);
    const removed =
      q.removed === 'only'
        ? sql`not t.on_pos`
        : q.removed === 'include'
          ? sql`true`
          : sql`t.on_pos`;
    const rows = await this.db.execute<{
      id: string;
      name: string;
      phone_e164: string | null;
      outlets_count: number;
      visit_count: number;
      currency: string | null;
      total_spend: string | null;
      first_visit_at: Date | null;
      last_visit_at: Date | null;
      on_pos: boolean;
      total: number;
    }>(sql`
      select t.*, count(*) over ()::int as total from (${scope}) t
      where ${removed} and ${searchWhere(q.q, sql`t.name`)} and ${segmentWhere(q.segment, scope)}
      order by ${sortBy(q.sort, sql`t.name`)}
      limit ${CUSTOMERS_PAGE_SIZE} offset ${(q.page - 1) * CUSTOMERS_PAGE_SIZE}`);
    const [firstStore] = await this.db
      .select({ timezone: stores.timezone })
      .from(stores)
      .where(eq(stores.brandId, brandId))
      .limit(1);
    const summaryScope = sql`select t.*, case when t.on_pos then null else now() end
      as removed_on_pos_at from (${scope}) t`;
    return {
      page: q.page,
      per_page: CUSTOMERS_PAGE_SIZE,
      total: rows.rows[0]?.total ?? 0,
      summary: await this.summary(summaryScope, firstStore?.timezone ?? 'Asia/Kolkata'),
      data: rows.rows.map((r) => ({
        id: r.id,
        name: r.name,
        phone: r.phone_e164,
        outlets_count: r.outlets_count,
        visit_count: r.visit_count,
        currency: r.currency,
        total_spend: r.total_spend,
        first_visit_at: iso(r.first_visit_at),
        last_visit_at: iso(r.last_visit_at),
        on_pos: r.on_pos,
      })),
    };
  }

  /** A profile with each outlet's record of the person. */
  private async profileView(brandId: string, profileId: string) {
    const [profile] = await this.db
      .select()
      .from(customerProfiles)
      .where(and(eq(customerProfiles.id, profileId), eq(customerProfiles.brandId, brandId)));
    if (!profile) throw customerNotFound();
    const members = await this.db.execute<{
      id: string;
      store_id: string;
      store_name: string;
      currency: string | null;
      name: string;
      phone: string | null;
      email: string | null;
      visit_count: number;
      total_spend: string;
      last_visit_at: Date | null;
      loyalty_points: string;
      top_items: string[];
      removed_on_pos_at: Date | null;
      erased_at: Date | null;
      profile_locked: boolean;
    }>(sql`
      select sc.id, sc.store_id, st.name as store_name, st.currency, sc.name, sc.phone, sc.email,
        sc.visit_count, sc.total_spend, sc.last_visit_at, sc.loyalty_points, sc.top_items,
        sc.removed_on_pos_at, sc.erased_at, sc.profile_locked
      from store_customers sc join stores st on st.id = sc.store_id
      where sc.profile_id = ${profileId} order by sc.last_visit_at desc nulls last`);
    return {
      id: profile.id,
      name: profile.displayName,
      phone: profile.phoneE164,
      outlets_count: profile.outletsCount,
      visit_count: profile.visitCount,
      currency: profile.currency,
      total_spend: profile.totalSpend,
      first_visit_at: iso(profile.firstVisitAt),
      last_visit_at: iso(profile.lastVisitAt),
      outlets: members.rows.map((m) => ({
        store_customer_id: m.id,
        store_id: m.store_id,
        store_name: m.store_name,
        currency: m.currency,
        name: m.name,
        phone: m.phone,
        email: m.email,
        visit_count: m.visit_count,
        total_spend: m.total_spend,
        last_visit_at: iso(m.last_visit_at),
        loyalty_points: m.loyalty_points,
        top_items: m.top_items ?? [],
        removed_on_pos_at: iso(m.removed_on_pos_at),
        erased: Boolean(m.erased_at),
        manually_linked: m.profile_locked,
      })),
    };
  }

  async brandDetail(ownerId: string, brandId: string, profileId: string) {
    await this.requireBrand(ownerId, brandId);
    return this.profileView(brandId, profileId);
  }

  async brandCsv(ownerId: string, brandId: string): Promise<string> {
    await this.requireBrand(ownerId, brandId);
    const rows = await this.db.execute<{
      name: string;
      phone_e164: string | null;
      outlets_count: number;
      visit_count: number;
      currency: string | null;
      total_spend: string | null;
      first_visit_at: Date | null;
      last_visit_at: Date | null;
      on_pos: boolean;
    }>(sql`select * from (${this.brandScope(brandId)}) t order by t.last_visit_at desc nulls last`);
    await this.audit(this.db, {
      action: 'export',
      ownerId,
      brandId,
      details: { scope: 'brand', rows: rows.rows.length },
    });
    return customersCsv(
      [
        'Name',
        'Phone',
        'Outlets',
        'Visits',
        'Total spend',
        'Currency',
        'First visit',
        'Last visit',
        'Removed from POS',
      ],
      rows.rows.map((r) => [
        r.name,
        r.phone_e164 ?? '',
        r.outlets_count,
        r.visit_count,
        r.total_spend ?? '',
        r.currency ?? '',
        iso(r.first_visit_at) ?? '',
        iso(r.last_visit_at) ?? '',
        r.on_pos ? '' : 'yes',
      ]),
    );
  }

  /** Puts every outlet record of `from` profiles under `into`; automatic matching won't undo it. */
  async merge(ownerId: string, brandId: string, into: string, from: string[]) {
    await this.requireBrand(ownerId, brandId);
    const others = from.filter((id) => id !== into);
    if (others.length === 0) throw new BadRequestException({ error: 'nothing_to_merge' });
    return this.db.transaction(async (tx) => {
      const found = await tx
        .select({ id: customerProfiles.id })
        .from(customerProfiles)
        .where(
          and(
            eq(customerProfiles.brandId, brandId),
            inArray(customerProfiles.id, [into, ...others]),
          ),
        );
      if (found.length !== others.length + 1) throw customerNotFound();
      await tx
        .update(storeCustomers)
        .set({ profileLocked: true })
        .where(eq(storeCustomers.profileId, into));
      await tx
        .update(storeCustomers)
        .set({ profileId: into, profileLocked: true })
        .where(inArray(storeCustomers.profileId, others));
      await recomputeProfiles(tx, [into, ...others]);
      await this.audit(tx, {
        action: 'merge',
        ownerId,
        brandId,
        details: { into, from: others },
      });
      return { profile_id: into };
    });
  }

  /** Takes one outlet record out of its profile into a profile of its own. */
  async split(ownerId: string, brandId: string, storeCustomerId: string) {
    await this.requireBrand(ownerId, brandId);
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ id: storeCustomers.id, profileId: storeCustomers.profileId })
        .from(storeCustomers)
        .innerJoin(customerProfiles, eq(customerProfiles.id, storeCustomers.profileId))
        .where(and(eq(storeCustomers.id, storeCustomerId), eq(customerProfiles.brandId, brandId)))
        .for('update');
      if (!row) throw customerNotFound();
      const profileId = await newLoneProfile(tx, brandId);
      await tx
        .update(storeCustomers)
        .set({ profileId, profileLocked: true })
        .where(eq(storeCustomers.id, row.id));
      await recomputeProfiles(tx, [row.profileId, profileId]);
      await this.audit(tx, {
        action: 'split',
        ownerId,
        brandId,
        details: { store_customer_id: row.id, from: row.profileId, into: profileId },
      });
      return { profile_id: profileId };
    });
  }

  /**
   * Joins cafés into one brand so they share a customer book. The person must own every café
   * named and every café already in their brands, since each brand's customers become visible to
   * the others' owners.
   */
  async join(ownerId: string, storeIds: string[]) {
    const ids = [...new Set(storeIds)];
    if (ids.length < 2) throw new BadRequestException({ error: 'two_stores_needed' });
    return this.db.transaction(async (tx) => {
      const owned = await tx
        .select({ id: stores.id, brandId: stores.brandId })
        .from(storeMembers)
        .innerJoin(stores, eq(stores.id, storeMembers.storeId))
        .where(
          and(
            eq(storeMembers.ownerId, ownerId),
            eq(storeMembers.role, 'owner'),
            inArray(stores.id, ids),
            ne(stores.status, 'deleted'),
          ),
        );
      if (owned.length !== ids.length) throw new NotFoundException({ error: 'store_not_found' });
      for (const brandId of new Set(owned.map((s) => s.brandId).filter((b): b is string => !!b))) {
        if (!(await this.brandStores(ownerId, brandId))) {
          throw new ConflictException({ error: 'brand_has_other_owners' });
        }
      }
      const target = await ensureBrand(tx, ids[0]);
      const moving = await tx
        .select({ id: stores.id })
        .from(stores)
        .where(
          and(
            inArray(stores.brandId, [
              ...new Set(owned.map((s) => s.brandId).filter((b): b is string => !!b)),
            ]),
            ne(stores.brandId, target),
          ),
        );
      const toMove = [...new Set([...ids.slice(1), ...moving.map((m) => m.id)])];
      for (const storeId of toMove) {
        await tx.update(stores).set({ brandId: target }).where(eq(stores.id, storeId));
        await relinkStore(tx, storeId, target);
      }
      await this.audit(tx, {
        action: 'join_brand',
        ownerId,
        brandId: target,
        details: { store_ids: [ids[0], ...toMove] },
      });
      return { brand_id: target };
    });
  }

  /** Takes one café out of its brand; its customers get a customer book of their own again. */
  async leave(store: StoreRow, ownerId: string) {
    if (!store.brandId) throw new ConflictException({ error: 'not_in_a_brand' });
    const brandId = store.brandId;
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(stores)
      .where(and(eq(stores.brandId, brandId), ne(stores.status, 'deleted')));
    if (n < 2) throw new ConflictException({ error: 'not_in_a_brand' });
    return this.db.transaction(async (tx: Tx) => {
      const [brand] = await tx
        .insert(brands)
        .values({ name: store.name })
        .returning({ id: brands.id });
      await tx.update(stores).set({ brandId: brand.id }).where(eq(stores.id, store.id));
      await relinkStore(tx, store.id, brand.id);
      await this.audit(tx, {
        action: 'leave_brand',
        ownerId,
        storeId: store.id,
        brandId,
        details: { new_brand_id: brand.id },
      });
      return { brand_id: brand.id };
    });
  }

  private async audit(
    db: Tx | Database,
    entry: {
      action: (typeof customerAuditLog.$inferInsert)['action'];
      ownerId: string;
      storeId?: string;
      brandId?: string | null;
      details: Record<string, unknown>;
    },
  ) {
    await db.insert(customerAuditLog).values({
      action: entry.action,
      ownerId: entry.ownerId,
      storeId: entry.storeId,
      brandId: entry.brandId ?? null,
      details: entry.details,
    });
  }
}

function customersCsv(header: string[], rows: (string | number)[][]): string {
  return toCsv([header, ...rows]);
}
