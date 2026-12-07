import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

export const CUSTOMER_SEGMENTS = ['new', 'regulars', 'at_risk', 'lapsed', 'top'] as const;
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number];
export const CUSTOMERS_PAGE_SIZE = 50;

export const customerListQuery = z.object({
  q: z.string().trim().min(1).max(64).optional(),
  segment: z.enum(CUSTOMER_SEGMENTS).optional(),
  removed: z.enum(['hide', 'include', 'only']).default('hide'),
  /** One outlet's stamp card members; the brand list ignores it. */
  loyalty: z.enum(['members']).optional(),
  sort: z.enum(['last_visit', 'spend', 'visits', 'name', 'first_visit']).default('last_visit'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type CustomerListQuery = z.infer<typeof customerListQuery>;

/**
 * Segment filters on a table aliased `t` with visit_count, total_spend, first_visit_at and
 * last_visit_at (store_customers and customer_profiles both have them). Visits are lifetime
 * counts, so "regulars" means 4+ visits with the last one in the past 90 days.
 */
export function segmentWhere(segment: CustomerSegment | undefined, scope: SQL): SQL {
  switch (segment) {
    case 'new':
      return sql`t.first_visit_at >= now() - interval '30 days'`;
    case 'regulars':
      return sql`t.visit_count >= 4 and t.last_visit_at >= now() - interval '90 days'`;
    case 'at_risk':
      return sql`t.visit_count >= 4 and t.last_visit_at < now() - interval '30 days'
        and t.last_visit_at >= now() - interval '60 days'`;
    case 'lapsed':
      return sql`t.last_visit_at < now() - interval '90 days'`;
    case 'top':
      return sql`t.total_spend > 0 and t.total_spend >= (
        select percentile_cont(0.9) within group (order by s.total_spend)
        from (${scope}) s where s.total_spend > 0)`;
    default:
      return sql`true`;
  }
}

/** Name contains the text, or the phone contains its digits (3 or more). */
export function searchWhere(q: string | undefined, nameCol: SQL): SQL {
  if (!q) return sql`true`;
  const like = `%${q.toLowerCase().replace(/[%_\\]/g, '\\$&')}%`;
  const digits = q.replace(/\D/g, '');
  return digits.length >= 3
    ? sql`(lower(${nameCol}) like ${like} or t.phone_e164 like ${`%${digits}%`})`
    : sql`lower(${nameCol}) like ${like}`;
}

export function sortBy(sort: CustomerListQuery['sort'], nameCol: SQL): SQL {
  switch (sort) {
    case 'spend':
      return sql`t.total_spend desc nulls last, t.id`;
    case 'visits':
      return sql`t.visit_count desc, t.last_visit_at desc nulls last, t.id`;
    case 'name':
      return sql`lower(${nameCol}) asc, t.id`;
    case 'first_visit':
      return sql`t.first_visit_at desc nulls last, t.id`;
    default:
      return sql`t.last_visit_at desc nulls last, t.id`;
  }
}

/** `98•••••210` style: the first two and last three digits of the national number. */
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  const national = phone.startsWith('+91') ? digits.slice(2) : digits;
  if (national.length < 6) return '•'.repeat(national.length);
  return `${national.slice(0, 2)}${'•'.repeat(national.length - 5)}${national.slice(-3)}`;
}

export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const at = email.indexOf('@');
  return at > 0 ? `${email[0]}•••${email.slice(at)}` : '•••';
}
