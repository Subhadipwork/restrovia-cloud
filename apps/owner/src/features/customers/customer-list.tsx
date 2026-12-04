'use client';

import { useEffect, useState } from 'react';
import { SeriesBarChart } from '@/components/series-bar-chart';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useDebounce } from '@/hooks/use-debounce';
import { formatMonth, timeAgo } from '@/lib/display';
import { cn } from '@/lib/utils';
import { type CustomerFilters, type CustomerSummary, SEGMENTS, type Segment } from './api';

/** Search, segment chips, sort, removed filter and the CSV button above a customer list. */
export function CustomerToolbar({
  filters,
  onChange,
  csvHref
}: {
  filters: CustomerFilters;
  onChange: (next: Partial<CustomerFilters>) => void;
  /** Absent for people who may not export. */
  csvHref?: string;
}) {
  const [search, setSearch] = useState(filters.q ?? '');
  const debounced = useDebounce(search, 400);
  useEffect(() => {
    if (debounced !== (filters.q ?? '')) onChange({ q: debounced || undefined });
  }, [debounced, filters.q, onChange]);

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <Input
          type='search'
          aria-label='Search by name or phone'
          placeholder='Name or phone'
          className='w-full sm:w-64'
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <NativeSelect
          aria-label='Sort by'
          value={filters.sort ?? 'last_visit'}
          onChange={(e) => onChange({ sort: e.target.value as CustomerFilters['sort'] })}
        >
          <NativeSelectOption value='last_visit'>Last visit</NativeSelectOption>
          <NativeSelectOption value='spend'>Total spend</NativeSelectOption>
          <NativeSelectOption value='visits'>Visits</NativeSelectOption>
          <NativeSelectOption value='first_visit'>Newest customers</NativeSelectOption>
          <NativeSelectOption value='name'>Name</NativeSelectOption>
        </NativeSelect>
        <NativeSelect
          aria-label='Customers removed on the POS'
          value={filters.removed ?? 'hide'}
          onChange={(e) => onChange({ removed: e.target.value as CustomerFilters['removed'] })}
        >
          <NativeSelectOption value='hide'>On the POS</NativeSelectOption>
          <NativeSelectOption value='include'>Including removed</NativeSelectOption>
          <NativeSelectOption value='only'>Removed from POS</NativeSelectOption>
        </NativeSelect>
        {csvHref && (
          <Button
            variant='outline'
            className='sm:ml-auto'
            nativeButton={false}
            render={<a href={csvHref} download aria-label='Download customers as CSV' />}
          >
            Download CSV
          </Button>
        )}
      </div>
      <div className='flex flex-wrap gap-2' role='group' aria-label='Segments'>
        <Button
          size='sm'
          variant={filters.segment ? 'outline' : 'default'}
          onClick={() => onChange({ segment: undefined })}
        >
          All
        </Button>
        {SEGMENTS.map((s) => (
          <Button
            key={s.value}
            size='sm'
            title={s.help}
            variant={filters.segment === s.value ? 'default' : 'outline'}
            onClick={() =>
              onChange({ segment: filters.segment === s.value ? undefined : (s.value as Segment) })
            }
          >
            {s.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** Totals and new customers per month. */
export function CustomerSummaryCards({ summary }: { summary: CustomerSummary }) {
  const bars = summary.new_by_month.map((m) => ({
    label: formatMonth(`${m.month}-01`),
    customers: m.new_customers
  }));
  return (
    <div className='grid gap-4 lg:grid-cols-3'>
      <div className='grid grid-cols-3 gap-4 lg:col-span-1 lg:grid-cols-1'>
        <Stat label='Customers' value={summary.customers.toLocaleString('en-IN')} />
        <Stat label='New in 30 days' value={summary.new_last_30_days.toLocaleString('en-IN')} />
        <Stat label='Came back' value={`${summary.returning_share}%`} hint='2 or more visits' />
      </div>
      <Card className='min-w-0 lg:col-span-2'>
        <CardHeader>
          <CardTitle>New customers by month</CardTitle>
          <CardDescription>By the month of their first paid visit.</CardDescription>
        </CardHeader>
        <CardContent>
          <SeriesBarChart
            rows={bars}
            series={[{ key: 'customers', label: 'New customers', color: 'var(--primary)' }]}
            formatValue={(n) => n.toLocaleString('en-IN')}
            className='aspect-auto h-48 w-full'
          />
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className='gap-1 py-4'>
      <CardHeader className='px-4'>
        <CardDescription>{label}</CardDescription>
        <CardTitle className='text-2xl tabular-nums'>{value}</CardTitle>
        {hint && <p className='text-muted-foreground text-xs'>{hint}</p>}
      </CardHeader>
    </Card>
  );
}

/** One customer in a list; opens the detail on click. */
export function CustomerRow({
  name,
  phone,
  lines,
  amount,
  removed,
  erased,
  onOpen
}: {
  name: string;
  phone: string | null;
  lines: string[];
  amount: string;
  removed?: boolean;
  erased?: boolean;
  onOpen: () => void;
}) {
  return (
    <li>
      <button
        type='button'
        onClick={onOpen}
        className='hover:bg-muted/50 flex w-full items-center justify-between gap-3 px-4 py-3 text-left'
      >
        <div className='min-w-0'>
          <div className='flex items-center gap-2 font-medium'>
            <span className={cn('truncate', erased && 'text-muted-foreground italic')}>
              {erased ? 'Erased customer' : name || 'No name'}
            </span>
            {removed && <Badge variant='outline'>Removed from POS</Badge>}
          </div>
          <div className='text-muted-foreground truncate text-xs'>
            {[phone, ...lines].filter(Boolean).join(' · ')}
          </div>
        </div>
        <div className='font-semibold tabular-nums'>{amount}</div>
      </button>
    </li>
  );
}

export const visitLine = (visits: number, lastVisit: string | null) =>
  `${visits} ${visits === 1 ? 'visit' : 'visits'}${lastVisit ? ` · last ${timeAgo(lastVisit)}` : ''}`;
