'use client';

import { parseAsString, useQueryState } from 'nuqs';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { useDebounce } from '@/hooks/use-debounce';
import { errorMessage } from '@/lib/api-client';
import { formatDateTime, formatMoney, timeAgo } from '@/lib/display';
import {
  type Brands,
  brandCustomersCsvUrl,
  useBrandCustomer,
  useBrandCustomers,
  useBrands,
  useJoinBrand,
  useLeaveBrand,
  useMergeCustomers,
  useSplitCustomer
} from './api';
import { CustomerRow, CustomerSummaryCards, CustomerToolbar, visitLine } from './customer-list';
import { useCustomerFilters } from './store-customers';

const spend = (amount: string | null, currency: string | null) =>
  amount === null ? 'Mixed currencies' : formatMoney(amount, currency ?? 'INR');

/** Every customer of a group of outlets that share one customer list. */
export function BrandCustomersScreen() {
  const { data: brands, error, isPending } = useBrands();
  const [brandParam, setBrand] = useQueryState('brand', parseAsString);

  if (error) return <p className='text-destructive text-sm'>{errorMessage(error)}</p>;
  if (isPending || !brands)
    return <Skeleton className='h-64' role='status' aria-label='Loading customers' />;
  if (brands.brands.length === 0) {
    return (
      <Card>
        <CardContent className='py-6 text-sm'>
          <p className='font-medium'>No customer lists yet</p>
          <p className='text-muted-foreground mt-1'>
            Add the free Customer sync add-on to a café you own and turn it on in its POS. Only
            owners of every café in a list can see it here.
          </p>
        </CardContent>
      </Card>
    );
  }
  const brand = brands.brands.find((b) => b.id === brandParam) ?? brands.brands[0];

  return (
    <div className='flex flex-col gap-4'>
      {brands.brands.length > 1 && (
        <NativeSelect
          aria-label='Customer list'
          className='sm:w-80'
          value={brand.id}
          onChange={(e) => void setBrand(e.target.value)}
        >
          {brands.brands.map((b) => (
            <NativeSelectOption key={b.id} value={b.id}>
              {b.stores.map((s) => s.name).join(' + ')}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
      <OutletsCard brand={brand} owned={brands.owned_stores} />
      <BrandList brandId={brand.id} />
    </div>
  );
}

function OutletsCard({
  brand,
  owned
}: {
  brand: Brands['brands'][number];
  owned: Brands['owned_stores'];
}) {
  const join = useJoinBrand();
  const leave = useLeaveBrand();
  const [adding, setAdding] = useState('');
  const others = owned.filter((s) => !brand.stores.some((b) => b.id === s.id));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Outlets sharing this list</CardTitle>
        <CardDescription>
          The same phone number at these outlets counts as one customer. Cafés in different lists
          never see each other’s customers.
        </CardDescription>
      </CardHeader>
      <CardContent className='flex flex-col gap-3'>
        <ul className='divide-y rounded-lg border'>
          {brand.stores.map((s) => (
            <li key={s.id} className='flex items-center justify-between gap-2 px-3 py-2 text-sm'>
              <span className='truncate'>{s.name}</span>
              {brand.stores.length > 1 && (
                <Button
                  size='sm'
                  variant='ghost'
                  disabled={leave.isPending}
                  onClick={() =>
                    leave.mutate(s.id, {
                      onSuccess: () => toast.success(`${s.name} now has a customer list of its own.`),
                      onError: (err) => toast.error(errorMessage(err))
                    })
                  }
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
        {others.length > 0 && (
          <div className='flex flex-wrap gap-2'>
            <NativeSelect
              aria-label='Café to add'
              value={adding}
              onChange={(e) => setAdding(e.target.value)}
            >
              <NativeSelectOption value=''>Add a café you own…</NativeSelectOption>
              {others.map((s) => (
                <NativeSelectOption key={s.id} value={s.id}>
                  {s.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <Button
              disabled={!adding || join.isPending}
              onClick={() =>
                join.mutate([brand.stores[0].id, adding], {
                  onSuccess: () => {
                    toast.success('The cafés now share one customer list.');
                    setAdding('');
                  },
                  onError: (err) => toast.error(errorMessage(err))
                })
              }
            >
              {join.isPending ? 'Adding…' : 'Add'}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function BrandList({ brandId }: { brandId: string }) {
  const [filters, setFilters] = useCustomerFilters();
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useBrandCustomers(brandId, filters);
  const first = data?.pages[0];
  const rows = data?.pages.flatMap((p) => p.data) ?? [];

  if (error) return <p className='text-destructive text-sm'>{errorMessage(error)}</p>;
  if (isPending || !first) return <Skeleton className='h-64' />;

  return (
    <>
      <CustomerSummaryCards summary={first.summary} />
      <CustomerToolbar
        filters={filters}
        onChange={setFilters}
        csvHref={brandCustomersCsvUrl(brandId)}
      />
      <p className='text-sm font-medium'>
        {first.total.toLocaleString('en-IN')} {first.total === 1 ? 'customer' : 'customers'}
      </p>
      <Card className='py-0'>
        <CardContent className='px-0'>
          {rows.length === 0 ? (
            <p className='text-muted-foreground p-8 text-center text-sm'>No customers match.</p>
          ) : (
            <ul className='divide-y'>
              {rows.map((c) => (
                <CustomerRow
                  key={c.id}
                  name={c.name}
                  phone={c.phone}
                  lines={[
                    visitLine(c.visit_count, c.last_visit_at),
                    `${c.outlets_count} ${c.outlets_count === 1 ? 'outlet' : 'outlets'}`
                  ]}
                  amount={spend(c.total_spend, c.currency)}
                  removed={!c.on_pos}
                  onOpen={() => setOpenId(c.id)}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {hasNextPage && (
        <Button
          variant='outline'
          className='self-center'
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {isFetchingNextPage ? 'Loading…' : 'Load more'}
        </Button>
      )}
      <ProfileSheet
        brandId={brandId}
        profileId={openId}
        onOpen={setOpenId}
        onClose={() => setOpenId(null)}
      />
    </>
  );
}

function ProfileSheet({
  brandId,
  profileId,
  onOpen,
  onClose
}: {
  brandId: string;
  profileId: string | null;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const { data: p, error } = useBrandCustomer(brandId, profileId);
  const split = useSplitCustomer(brandId);

  return (
    <Sheet open={!!profileId} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className='overflow-y-auto sm:max-w-md'>
        <SheetHeader>
          <SheetTitle>{p?.name || 'Customer'}</SheetTitle>
          <SheetDescription>
            {p ? `${p.phone ?? 'No phone number'} · first visit ${formatDateTime(p.first_visit_at)}` : ''}
          </SheetDescription>
        </SheetHeader>
        {error ? (
          <p className='text-destructive px-4 text-sm'>{errorMessage(error)}</p>
        ) : !p ? (
          <Skeleton className='mx-4 h-40' />
        ) : (
          <div className='flex flex-col gap-4 px-4 pb-6 text-sm'>
            <p>
              <span className='font-medium'>{p.visit_count} visits</span> ·{' '}
              {spend(p.total_spend, p.currency)} · last {timeAgo(p.last_visit_at)}
            </p>
            <ul className='flex flex-col gap-2'>
              {p.outlets.map((o) => (
                <li key={o.store_customer_id} className='rounded-lg border p-3'>
                  <div className='flex items-center justify-between gap-2'>
                    <span className='font-medium'>{o.store_name}</span>
                    {o.removed_on_pos_at && <Badge variant='outline'>Removed from POS</Badge>}
                  </div>
                  <p className='text-muted-foreground'>
                    {o.erased ? 'Erased customer' : o.name || 'No name'}
                    {o.phone && ` · ${o.phone}`}
                  </p>
                  <p className='text-muted-foreground'>
                    {visitLine(o.visit_count, o.last_visit_at)} ·{' '}
                    {formatMoney(o.total_spend, o.currency ?? 'INR')} ·{' '}
                    {Number(o.loyalty_points).toLocaleString('en-IN')} points
                  </p>
                  {p.outlets.length > 1 && (
                    <Button
                      size='sm'
                      variant='ghost'
                      className='mt-1 -ml-2'
                      disabled={split.isPending}
                      onClick={() =>
                        split.mutate(o.store_customer_id, {
                          onSuccess: () => toast.success('Separated into its own customer.'),
                          onError: (err) => toast.error(errorMessage(err))
                        })
                      }
                    >
                      Not the same person: separate
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <MergeBox brandId={brandId} into={p.id} onMerged={() => onOpen(p.id)} />
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** Finds another customer of the brand and merges them into this one. */
function MergeBox({
  brandId,
  into,
  onMerged
}: {
  brandId: string;
  into: string;
  onMerged: () => void;
}) {
  const [search, setSearch] = useState('');
  const q = useDebounce(search, 400);
  const { data } = useBrandCustomers(q.length >= 2 ? brandId : undefined, { q, removed: 'include' });
  const merge = useMergeCustomers(brandId);
  const matches = (data?.pages[0]?.data ?? []).filter((c) => c.id !== into).slice(0, 5);

  return (
    <div className='flex flex-col gap-2 border-t pt-4'>
      <p className='font-medium'>Same person with another number?</p>
      <Input
        type='search'
        placeholder='Find by name or phone'
        aria-label='Find a customer to merge'
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {matches.map((c) => (
        <div key={c.id} className='flex items-center justify-between gap-2'>
          <span className='truncate'>
            {c.name || 'No name'} · {c.phone ?? 'no phone'}
          </span>
          <Button
            size='sm'
            variant='outline'
            disabled={merge.isPending}
            onClick={() =>
              merge.mutate(
                { into, from: [c.id] },
                {
                  onSuccess: () => {
                    toast.success('Merged into one customer.');
                    setSearch('');
                    onMerged();
                  },
                  onError: (err) => toast.error(errorMessage(err))
                }
              )
            }
          >
            Merge
          </Button>
        </div>
      ))}
    </div>
  );
}
