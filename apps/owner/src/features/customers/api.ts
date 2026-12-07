'use client';

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient
} from '@tanstack/react-query';
import { ownerApi } from '@/lib/api-client';

export const SEGMENTS = [
  { value: 'new', label: 'New', help: 'First visit in the last 30 days' },
  { value: 'regulars', label: 'Regulars', help: '4+ visits, last one in the past 90 days' },
  { value: 'at_risk', label: 'At risk', help: 'Regulars with no visit for 30–60 days' },
  { value: 'lapsed', label: 'Lapsed', help: 'No visit for more than 90 days' },
  { value: 'top', label: 'Top spenders', help: 'The top 10% by total spend' }
] as const;
export type Segment = (typeof SEGMENTS)[number]['value'];

export type CustomerFilters = {
  q?: string;
  segment?: Segment;
  removed?: 'hide' | 'include' | 'only';
  sort?: 'last_visit' | 'spend' | 'visits' | 'name' | 'first_visit';
  /** One outlet's stamp card members. */
  loyalty?: 'members';
};

export type StoreLoyaltyCard = {
  stamps: number;
  total_stamps: number;
  rewards_ready: number;
  rewards_used: number;
  offers: boolean;
  source: string | null;
  joined_at: string | null;
  last_stamp_at: string | null;
};

export type CustomerSummary = {
  customers: number;
  new_last_30_days: number;
  returning_share: number;
  new_by_month: { month: string; new_customers: number }[];
};

export type StoreCustomer = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  visit_count: number;
  total_spend: string;
  first_visit_at: string | null;
  last_visit_at: string | null;
  loyalty_points: string;
  loyalty_card: StoreLoyaltyCard | null;
  tags: string[];
  top_items: string[];
  is_active: boolean;
  removed_on_pos_at: string | null;
  erased: boolean;
  outlets_count: number;
};

export type SyncStatus = {
  addon: boolean;
  last_batch_at: string | null;
  sources: { device_name: string | null; last_batch_at: string | null }[];
};

type Page<T> = {
  page: number;
  per_page: number;
  total: number;
  summary: CustomerSummary;
  data: T[];
};
export type StoreCustomerPage = Page<StoreCustomer> & { sync: SyncStatus };

export type ProfileOutlet = {
  store_customer_id: string;
  store_id: string;
  store_name: string;
  currency: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  visit_count: number;
  total_spend: string;
  last_visit_at: string | null;
  loyalty_points: string;
  top_items: string[];
  removed_on_pos_at: string | null;
  erased: boolean;
  manually_linked: boolean;
};

export type Profile = {
  id: string;
  name: string;
  phone: string | null;
  outlets_count: number;
  visit_count: number;
  currency: string | null;
  total_spend: string | null;
  first_visit_at: string | null;
  last_visit_at: string | null;
  outlets: ProfileOutlet[];
};

export type StoreCustomerDetail = StoreCustomer & { profile: Profile | null };

export type BrandCustomer = {
  id: string;
  name: string;
  phone: string | null;
  outlets_count: number;
  visit_count: number;
  currency: string | null;
  total_spend: string | null;
  first_visit_at: string | null;
  last_visit_at: string | null;
  on_pos: boolean;
};

export type Brands = {
  brands: { id: string; name: string; stores: { id: string; name: string }[]; customers: number }[];
  owned_stores: { id: string; name: string; brand_id: string | null }[];
};

const query = (params: Record<string, string | number | undefined>) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== '') qs.set(k, String(v));
  const s = qs.toString();
  return s ? `?${s}` : '';
};

const nextPage = (last: { page: number; per_page: number; total: number }) =>
  last.page * last.per_page < last.total ? last.page + 1 : undefined;

export const useStoreCustomers = (storeId: string, filters: CustomerFilters) =>
  useInfiniteQuery({
    queryKey: ['owner', 'store', storeId, 'customers', filters],
    queryFn: ({ pageParam }) =>
      ownerApi<StoreCustomerPage>(
        `/stores/${storeId}/customers${query({ ...filters, page: pageParam })}`
      ),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData
  });

export const useStoreCustomer = (storeId: string, customerId: string | null) =>
  useQuery({
    queryKey: ['owner', 'store', storeId, 'customer', customerId],
    queryFn: () => ownerApi<StoreCustomerDetail>(`/stores/${storeId}/customers/${customerId}`),
    enabled: !!customerId
  });

export const storeCustomersCsvUrl = (storeId: string) =>
  `/api/owner/stores/${storeId}/customers.csv`;

export const useBrands = () =>
  useQuery({
    queryKey: ['owner', 'brands'],
    queryFn: () => ownerApi<Brands>('/brands')
  });

export const useBrandCustomers = (brandId: string | undefined, filters: CustomerFilters) =>
  useInfiniteQuery({
    queryKey: ['owner', 'brand', brandId, 'customers', filters],
    queryFn: ({ pageParam }) =>
      ownerApi<Page<BrandCustomer>>(
        `/brands/${brandId}/customers${query({ ...filters, page: pageParam })}`
      ),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData,
    enabled: !!brandId
  });

export const useBrandCustomer = (brandId: string | undefined, profileId: string | null) =>
  useQuery({
    queryKey: ['owner', 'brand', brandId, 'customer', profileId],
    queryFn: () => ownerApi<Profile>(`/brands/${brandId}/customers/${profileId}`),
    enabled: !!brandId && !!profileId
  });

export const brandCustomersCsvUrl = (brandId: string) =>
  `/api/owner/brands/${brandId}/customers.csv`;

/** Refreshes every customer list and the brand list after a change. */
function useRefresh() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      predicate: (q) =>
        q.queryKey[0] === 'owner' &&
        (q.queryKey[1] === 'brands' ||
          q.queryKey[1] === 'brand' ||
          (q.queryKey[1] === 'store' &&
            (q.queryKey[3] === 'customers' || q.queryKey[3] === 'customer')))
    });
}

export function useEraseCustomer(storeId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (customerId: string) =>
      ownerApi(`/stores/${storeId}/customers/${customerId}/erase`, { method: 'POST' }),
    onSuccess: refresh
  });
}

export function useMergeCustomers(brandId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: { into: string; from: string[] }) =>
      ownerApi(`/brands/${brandId}/customers/merge`, { method: 'POST', body }),
    onSuccess: refresh
  });
}

export function useSplitCustomer(brandId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (storeCustomerId: string) =>
      ownerApi<{ profile_id: string }>(`/brands/${brandId}/customers/split`, {
        method: 'POST',
        body: { store_customer_id: storeCustomerId }
      }),
    onSuccess: refresh
  });
}

export function useJoinBrand() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (storeIds: string[]) =>
      ownerApi<{ brand_id: string }>('/brands/join', {
        method: 'POST',
        body: { store_ids: storeIds }
      }),
    onSuccess: refresh
  });
}

export function useLeaveBrand() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (storeId: string) =>
      ownerApi<{ brand_id: string }>(`/stores/${storeId}/brand/leave`, { method: 'POST' }),
    onSuccess: refresh
  });
}
