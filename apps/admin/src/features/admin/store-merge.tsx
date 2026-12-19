'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { useCan } from '@/features/auth/use-admin';
import { ApiError, errorMessage } from '@/lib/api-client';
import { formatDay, LICENCE_LABELS, licenceTone, storeCode, timeAgo } from '@/lib/display';
import {
  type MergePreview,
  type StoreDetail,
  useMergePreview,
  useMergeStore,
  useRestoreStore,
  useStoreDuplicates,
  useStores
} from './api';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** On a removed store: where it went, and Restore. */
export function RemovedStoreCard({ data }: { data: StoreDetail }) {
  const canRestore = useCan('stores.devices');
  const restore = useRestoreStore(data.store.id);
  const [confirm, setConfirm] = useState(false);
  if (data.store.status !== 'deleted') return null;
  const into = data.merged_into;

  return (
    <Alert>
      <AlertTitle>{into ? 'Merged into another store' : 'Removed'}</AlertTitle>
      <AlertDescription className='flex flex-col gap-3'>
        <p>
          {into ? (
            <>
              On {formatDay(data.store.deletedAt)} this store was merged into{' '}
              <Link href={`/dashboard/stores/${into.id}`} className='font-medium underline'>
                {into.name || 'Unnamed store'}
              </Link>{' '}
              ({storeCode(into.id)}). Its computers, orders, backups and customers are there now.
            </>
          ) : (
            <>
              On {formatDay(data.store.deletedAt)} this store was removed, because its last POS
              moved to another store.
            </>
          )}{' '}
          Restore makes it a live store again. Computers that moved stay where they are.
        </p>
        {canRestore && (
          <div>
            <Button
              size='sm'
              variant='outline'
              disabled={restore.isPending}
              onClick={() => {
                if (!confirm) return setConfirm(true);
                restore.mutate(undefined, {
                  onSuccess: () => toast.success('Store restored'),
                  onError: (err) => toast.error(errorMessage(err))
                });
              }}
            >
              {restore.isPending ? 'Restoring…' : confirm ? 'Confirm restore' : 'Restore store'}
            </Button>
          </div>
        )}
      </AlertDescription>
    </Alert>
  );
}

/** The live stores that look like this café, side by side, each with Merge into. */
export function DuplicatesCard({ data }: { data: StoreDetail }) {
  const live = data.store.status !== 'deleted';
  const { data: found } = useStoreDuplicates(data.store.id);
  const canMerge = useCan('stores.devices');
  const [target, setTarget] = useState<string | null>(null);
  if (!live || !found || found.stores.length < 2) return null;
  const keep = found.keep_id;

  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-base'>Possible duplicates</CardTitle>
      </CardHeader>
      <CardContent className='flex flex-col gap-3'>
        <p className='text-muted-foreground text-sm'>
          These stores have the same email, phone, or name and address as this one, or the same name
          and an owner in common. If they are one café, keep one and merge the others into it.
          {keep === data.store.id &&
            ' This store looks like the one to keep: open the other store and merge it into this one.'}
        </p>
        <div className='overflow-x-auto'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Store</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Last seen</TableHead>
                <TableHead>Computers</TableHead>
                <TableHead>Orders</TableHead>
                <TableHead>Backups</TableHead>
                <TableHead>Licence</TableHead>
                <TableHead>Owners</TableHead>
                {canMerge && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {found.stores.map((s, i) => (
                <TableRow key={s.id}>
                  <TableCell>
                    {i === 0 ? (
                      <span className='font-medium'>{s.name || 'Unnamed store'}</span>
                    ) : (
                      <Link
                        href={`/dashboard/stores/${s.id}`}
                        className='font-medium hover:underline'
                      >
                        {s.name || 'Unnamed store'}
                      </Link>
                    )}
                    <div className='text-muted-foreground text-xs'>
                      <span className='font-mono'>{storeCode(s.id)}</span>
                      {i === 0 && ' · this store'}
                    </div>
                    {s.id === keep && (
                      <Badge variant='outline' className='mt-1'>
                        Suggested to keep
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className='text-sm'>{formatDay(s.created_at)}</TableCell>
                  <TableCell className='text-sm'>
                    {s.last_seen_at ? timeAgo(s.last_seen_at) : 'never'}
                  </TableCell>
                  <TableCell className='tabular-nums'>{s.computers}</TableCell>
                  <TableCell className='tabular-nums'>{s.orders}</TableCell>
                  <TableCell className='tabular-nums'>{s.backups}</TableCell>
                  <TableCell>
                    <Badge variant={licenceTone(s.licence_status)}>
                      {LICENCE_LABELS[s.licence_status ?? 'none']}
                    </Badge>
                    {s.plan_name && (
                      <div className='text-muted-foreground mt-1 text-xs'>{s.plan_name}</div>
                    )}
                  </TableCell>
                  <TableCell className='text-sm break-all'>{s.owners.join(', ') || '—'}</TableCell>
                  {canMerge && (
                    <TableCell className='text-right'>
                      {i > 0 && (
                        <Button
                          size='sm'
                          variant={s.id === keep ? 'default' : 'outline'}
                          onClick={() => setTarget(s.id)}
                        >
                          Merge into it
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
      {target && (
        <MergeStoreDialog
          storeId={data.store.id}
          initialTarget={target}
          onClose={() => setTarget(null)}
        />
      )}
    </Card>
  );
}

/** Merge into… for any store, picked by name, phone or store code. */
export function MergeIntoButton({ data }: { data: StoreDetail }) {
  const canMerge = useCan('stores.devices');
  const [open, setOpen] = useState(false);
  if (!canMerge || data.store.status === 'deleted') return null;
  return (
    <>
      <Button size='sm' variant='outline' onClick={() => setOpen(true)}>
        Merge into…
      </Button>
      {open && (
        <MergeStoreDialog
          storeId={data.store.id}
          initialTarget={null}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function MergeStoreDialog({
  storeId,
  initialTarget,
  onClose
}: {
  storeId: string;
  initialTarget: string | null;
  onClose: () => void;
}) {
  const [targetId, setTargetId] = useState(initialTarget);
  const [search, setSearch] = useState('');
  const router = useRouter();
  const found = useStores({ search: search.trim() || undefined, page: 1, per_page: 5 });
  const preview = useMergePreview(storeId, targetId);
  const merge = useMergeStore(storeId);
  const candidates = (found.data?.data ?? []).filter(
    (s) => s.id !== storeId && s.status !== 'deleted'
  );
  const p = preview.data;

  const submit = () => {
    if (!targetId) return;
    merge.mutate(targetId, {
      onSuccess: () => {
        toast.success('Stores merged. The POS picks up its new store within a minute.');
        onClose();
        router.push(`/dashboard/stores/${targetId}`);
      },
      onError: (err) => toast.error(mergeError(err))
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>Merge into another store</DialogTitle>
          <DialogDescription>
            For one café registered twice. This store&rsquo;s computers and cloud data move to the
            store you keep, which keeps its plan and primary owner. This store is marked deleted;
            nothing is erased, and Restore brings it back.
          </DialogDescription>
        </DialogHeader>
        {!targetId ? (
          <div className='flex flex-col gap-2'>
            <Label htmlFor='merge-search'>Store to keep</Label>
            <Input
              id='merge-search'
              placeholder='Name, phone or store code'
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <ul className='flex flex-col gap-1'>
              {candidates.map((s) => (
                <li key={s.id}>
                  <Button
                    variant='outline'
                    size='sm'
                    className='w-full justify-between'
                    onClick={() => setTargetId(s.id)}
                  >
                    <span className='truncate'>{s.name || 'Unnamed store'}</span>
                    <span className='text-muted-foreground font-mono text-xs'>
                      {storeCode(s.id)}
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : preview.isPending ? (
          <p className='text-muted-foreground text-sm'>Checking what moves…</p>
        ) : preview.error ? (
          <div className='flex flex-col items-start gap-2'>
            <p className='text-destructive text-sm'>{mergeError(preview.error)}</p>
            {!initialTarget && (
              <Button size='sm' variant='ghost' onClick={() => setTargetId(null)}>
                Choose another store
              </Button>
            )}
          </div>
        ) : (
          p && (
            <MergeSummary preview={p} onChange={initialTarget ? null : () => setTargetId(null)} />
          )
        )}
        <DialogFooter>
          <Button variant='outline' onClick={onClose}>
            Cancel
          </Button>
          <Button variant='destructive' disabled={!p || merge.isPending} onClick={submit}>
            {merge.isPending ? 'Merging…' : 'Merge stores'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MergeSummary({
  preview: p,
  onChange
}: {
  preview: MergePreview;
  onChange: (() => void) | null;
}) {
  const { stays } = p;
  const left = [
    stays.licence && `its licence (${LICENCE_LABELS[stays.licence] ?? stays.licence})`,
    stays.addons.length > 0 && `add-ons: ${stays.addons.join(', ')}`,
    stays.menu_items !== null && `its cloud menu (${plural(stays.menu_items, 'item')})`,
    stays.table_qr && 'its Table QR codes'
  ].filter(Boolean);

  return (
    <div className='flex flex-col gap-3 text-sm'>
      <div className='flex items-center justify-between gap-2 rounded-md border p-2'>
        <span>
          Keep <span className='font-medium'>{p.target.name || 'Unnamed store'}</span>{' '}
          <span className='text-muted-foreground font-mono'>{storeCode(p.target.id)}</span>
        </span>
        {onChange && (
          <Button size='sm' variant='ghost' onClick={onChange}>
            Change
          </Button>
        )}
      </div>
      <div>
        <h3 className='mb-1 font-medium'>Moves to that store</h3>
        <ul className='text-muted-foreground flex list-disc flex-col gap-1 pl-5'>
          {p.devices.map((d) => (
            <li key={d.id}>
              POS {d.device_name ?? 'Unnamed'} ({d.platform ?? 'unknown'})
              {d.replaces &&
                `, switching off ${d.replaces.device_name ?? 'Unnamed'} there, last seen ${timeAgo(d.replaces.last_seen_at)}`}
            </li>
          ))}
          {p.devices.length === 0 && <li>No working POS</li>}
          {p.retired_devices > 0 && (
            <li>
              {plural(p.retired_devices, 'switched-off POS', 'switched-off POS')} and its records
            </li>
          )}
          <li>
            {plural(p.orders, 'cloud order')} and {plural(p.backups, 'cloud backup')}
          </li>
          <li>
            {plural(p.customers.moving, 'customer')}
            {p.customers.already_there > 0 &&
              `; ${p.customers.already_there} more are already there, and the POS sends them again`}
          </li>
          {p.members.length > 0 && (
            <li>Team: {p.members.map((m) => `${m.email} (${m.role})`).join(', ')}</li>
          )}
        </ul>
      </div>
      {left.length > 0 && (
        <div>
          <h3 className='mb-1 font-medium'>Stays on this store</h3>
          <p className='text-muted-foreground'>
            {capitalize(left.join('; '))}. The moved POS sends its menu and Table QR to the store
            you keep.
          </p>
        </div>
      )}
    </div>
  );
}

function mergeError(err: unknown): string {
  const code = err instanceof ApiError ? err.body.error : undefined;
  if (code === 'device_limit')
    return 'The store you keep has no room for another POS, and all of its computers are online. Give it a plan with more computers first.';
  if (code === 'target_over_limit')
    return 'The store you keep has more computers than its plan allows. Switch some off or give it a plan with more computers first.';
  if (code === 'same_store') return 'Choose a different store to keep.';
  if (code === 'store_deleted') return 'This store was already removed or merged.';
  if (code === 'target_store_not_found') return 'That store was removed. Choose another one.';
  return errorMessage(err);
}
