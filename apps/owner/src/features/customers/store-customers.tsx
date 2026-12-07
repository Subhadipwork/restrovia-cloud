'use client';

import { parseAsString, useQueryStates } from 'nuqs';
import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api-client';
import { formatDateTime, formatMoney, timeAgo } from '@/lib/display';
import { useStores } from '../stores/api';
import {
  type CustomerFilters,
  type StoreLoyaltyCard,
  storeCustomersCsvUrl,
  useEraseCustomer,
  useStoreCustomer,
  useStoreCustomers
} from './api';
import { CustomerRow, CustomerSummaryCards, CustomerToolbar, visitLine } from './customer-list';

export function useCustomerFilters(): [CustomerFilters, (next: Partial<CustomerFilters>) => void] {
  const [params, setParams] = useQueryStates({
    q: parseAsString,
    segment: parseAsString,
    removed: parseAsString,
    sort: parseAsString,
    loyalty: parseAsString
  });
  const filters = {
    q: params.q ?? undefined,
    segment: (params.segment ?? undefined) as CustomerFilters['segment'],
    removed: (params.removed ?? undefined) as CustomerFilters['removed'],
    sort: (params.sort ?? undefined) as CustomerFilters['sort'],
    loyalty: params.loyalty === 'members' ? ('members' as const) : undefined
  };
  const update = useCallback(
    (next: Partial<CustomerFilters>) =>
      void setParams(
        Object.fromEntries(Object.entries(next).map(([k, v]) => [k, v ?? null])) as Record<
          string,
          string | null
        >
      ),
    [setParams]
  );
  return [filters, update];
}

/** One café's customers. */
export function StoreCustomersScreen({ storeId }: { storeId: string }) {
  const { data: stores } = useStores();
  const store = stores?.find((s) => s.id === storeId);
  const isOwner = store?.role === 'owner';
  const [filters, setFilters] = useCustomerFilters();
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useStoreCustomers(storeId, filters);
  const first = data?.pages[0];
  const rows = data?.pages.flatMap((p) => p.data) ?? [];
  const currency = store?.currency ?? 'INR';

  if (error) return <p className='text-destructive text-sm'>{errorMessage(error)}</p>;
  if (isPending || !first || !store)
    return <Skeleton className='h-64' role='status' aria-label='Loading customers' />;

  const neverSynced = !first.sync.last_batch_at && first.summary.customers === 0;
  if (neverSynced) return <NoCustomersYet addon={first.sync.addon} storeId={storeId} />;

  return (
    <div className='flex flex-col gap-4'>
      <p className='text-muted-foreground text-sm'>
        {first.sync.addon
          ? `Last sent from the POS ${timeAgo(first.sync.last_batch_at)}.`
          : 'Customer sync is paused: add it again from the Marketplace. The list below stays.'}{' '}
        Customers deleted on the POS stay here.
      </p>
      <CustomerSummaryCards summary={first.summary} />
      <CustomerToolbar
        filters={filters}
        onChange={setFilters}
        csvHref={isOwner ? storeCustomersCsvUrl(storeId) : undefined}
      />
      <div className='flex flex-wrap items-center gap-2'>
        <p className='text-sm font-medium'>
          {first.total.toLocaleString('en-IN')}{' '}
          {filters.loyalty === 'members'
            ? first.total === 1
              ? 'stamp card member'
              : 'stamp card members'
            : first.total === 1
              ? 'customer'
              : 'customers'}
        </p>
        {filters.loyalty === 'members' && (
          <Button variant='ghost' size='sm' onClick={() => setFilters({ loyalty: undefined })}>
            Show all customers
          </Button>
        )}
      </div>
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
                    ...(c.loyalty_card ? [stampLine(c.loyalty_card)] : []),
                    ...(c.outlets_count > 1 ? [`${c.outlets_count} outlets`] : [])
                  ]}
                  amount={formatMoney(c.total_spend, currency)}
                  removed={!!c.removed_on_pos_at}
                  erased={c.erased}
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
      <StoreCustomerSheet
        storeId={storeId}
        customerId={openId}
        currency={currency}
        timeZone={store.timezone}
        isOwner={isOwner}
        onClose={() => setOpenId(null)}
      />
    </div>
  );
}

function NoCustomersYet({ addon, storeId }: { addon: boolean; storeId: string }) {
  return (
    <Card>
      <CardContent className='flex flex-col items-start gap-3 py-6'>
        <p className='font-medium'>No customers yet</p>
        <p className='text-muted-foreground text-sm'>
          {addon
            ? 'Turn on Customer sync in the POS: Settings → Backup & Data. Customers appear here a minute later.'
            : 'Customer sync is a free add-on. Add it in the Marketplace, then turn it on in the POS: Settings → Backup & Data.'}
        </p>
        {!addon && (
          <Button nativeButton={false} render={<a href={`/dashboard/${storeId}/marketplace`} aria-label='Open Marketplace' />}>
            Open Marketplace
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function StoreCustomerSheet({
  storeId,
  customerId,
  currency,
  timeZone,
  isOwner,
  onClose
}: {
  storeId: string;
  customerId: string | null;
  currency: string;
  timeZone: string;
  isOwner: boolean;
  onClose: () => void;
}) {
  const { data: c, error } = useStoreCustomer(storeId, customerId);
  const [confirmErase, setConfirmErase] = useState(false);
  const erase = useEraseCustomer(storeId);

  return (
    <Sheet open={!!customerId} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className='overflow-y-auto sm:max-w-md'>
        <SheetHeader>
          <SheetTitle>{c ? (c.erased ? 'Erased customer' : c.name || 'No name') : 'Customer'}</SheetTitle>
          <SheetDescription>
            {c?.removed_on_pos_at
              ? `Removed from the POS ${timeAgo(c.removed_on_pos_at)}; kept here.`
              : 'As the POS last sent it.'}
          </SheetDescription>
        </SheetHeader>
        {error ? (
          <p className='text-destructive px-4 text-sm'>{errorMessage(error)}</p>
        ) : !c ? (
          <Skeleton className='mx-4 h-40' />
        ) : (
          <div className='flex flex-col gap-4 px-4 pb-6 text-sm'>
            <dl className='grid grid-cols-2 gap-x-4 gap-y-2'>
              <Field label='Phone' value={c.phone} />
              <Field label='Email' value={c.email} />
              <Field label='Visits' value={String(c.visit_count)} />
              <Field label='Total spend' value={formatMoney(c.total_spend, currency)} />
              <Field label='First visit' value={formatDateTime(c.first_visit_at, timeZone)} />
              <Field label='Last visit' value={formatDateTime(c.last_visit_at, timeZone)} />
              <Field label='Loyalty points' value={Number(c.loyalty_points).toLocaleString('en-IN')} />
              <Field label='Status' value={c.is_active ? 'Active' : 'Inactive on the POS'} />
            </dl>
            {c.loyalty_card && (
              <div className='rounded-lg border p-3'>
                <p className='font-medium'>Stamp card</p>
                <dl className='mt-2 grid grid-cols-2 gap-x-4 gap-y-2'>
                  <Field label='Stamps on the card' value={String(c.loyalty_card.stamps)} />
                  <Field label='All stamps' value={String(c.loyalty_card.total_stamps)} />
                  <Field label='Rewards ready' value={String(c.loyalty_card.rewards_ready)} />
                  <Field label='Rewards used' value={String(c.loyalty_card.rewards_used)} />
                  <Field
                    label='Joined'
                    value={`${formatDateTime(c.loyalty_card.joined_at, timeZone)}${
                      c.loyalty_card.source ? ` · ${SOURCES[c.loyalty_card.source] ?? c.loyalty_card.source}` : ''
                    }`}
                  />
                  <Field
                    label='Last stamp'
                    value={formatDateTime(c.loyalty_card.last_stamp_at, timeZone)}
                  />
                  <Field label='WhatsApp offers' value={c.loyalty_card.offers ? 'Yes' : 'No'} />
                </dl>
              </div>
            )}
            {c.top_items.length > 0 && (
              <div>
                <p className='text-muted-foreground mb-1 text-xs'>Orders most</p>
                <div className='flex flex-wrap gap-1'>
                  {c.top_items.map((item) => (
                    <Badge key={item} variant='secondary'>
                      {item}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            {c.profile && c.profile.outlets_count > 1 && (
              <div className='rounded-lg border p-3'>
                <p className='font-medium'>Across {c.profile.outlets_count} outlets</p>
                <p className='text-muted-foreground'>
                  {c.profile.visit_count} visits
                  {c.profile.total_spend !== null &&
                    ` · ${formatMoney(c.profile.total_spend, c.profile.currency ?? currency)}`}
                </p>
                <ul className='mt-2 space-y-1'>
                  {c.profile.outlets.map((o) => (
                    <li key={o.store_customer_id} className='flex justify-between gap-2'>
                      <span className='truncate'>{o.store_name}</span>
                      <span className='tabular-nums'>{o.visit_count} visits</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {isOwner && !c.erased && (
              <Button
                variant='outline'
                className='self-start text-destructive'
                onClick={() => setConfirmErase(true)}
              >
                Erase personal details
              </Button>
            )}
          </div>
        )}
        <AlertDialog open={confirmErase} onOpenChange={setConfirmErase}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Erase this customer’s personal details?</AlertDialogTitle>
              <AlertDialogDescription>
                Use this when a customer asks you to delete their data. Their name, phone number and
                email are blanked here for good, even if the POS sends them again. Their visits and
                spend stay in your totals. Delete them on the POS too.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep</AlertDialogCancel>
              <AlertDialogAction
                variant='destructive'
                disabled={erase.isPending}
                onClick={() =>
                  customerId &&
                  erase.mutate(customerId, {
                    onSuccess: () => {
                      toast.success('Personal details erased.');
                      setConfirmErase(false);
                    },
                    onError: (err) => toast.error(errorMessage(err))
                  })
                }
              >
                {erase.isPending ? 'Erasing…' : 'Erase'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  );
}

const SOURCES: Record<string, string> = {
  table_page: 'from the table QR',
  receipt: 'from a receipt QR'
};

function stampLine(card: StoreLoyaltyCard): string {
  const stamps = `${card.stamps} ${card.stamps === 1 ? 'stamp' : 'stamps'}`;
  return card.rewards_ready > 0 ? `${stamps} · ${card.rewards_ready} ready` : stamps;
}

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className='text-muted-foreground text-xs'>{label}</dt>
      <dd className='truncate'>{value || '—'}</dd>
    </div>
  );
}
