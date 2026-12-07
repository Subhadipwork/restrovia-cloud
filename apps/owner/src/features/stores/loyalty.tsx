'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiError, errorMessage, ownerApi } from '@/lib/api-client';
import {
  loyaltyProgrammeSchema,
  type LoyaltyProgramme,
  type TableQrAction,
  type TableQrLoyalty
} from '@restrovia/shared';

type Change = {
  status: 'waiting' | 'applied' | 'refused' | 'expired';
  refused: { action: TableQrAction; error: string }[];
  created_at: string;
};

type Overview = {
  addon: boolean;
  loyalty_addon: boolean;
  role: 'owner' | 'manager';
  online: boolean;
  changes: Change[];
  waiting: TableQrAction[];
  synced: boolean;
  loyalty?: TableQrLoyalty | null;
};

const MAX_TIERS = 5;

const EMPTY: LoyaltyProgramme = {
  enabled: false,
  name: 'Rewards',
  colour: '',
  min_bill: 0,
  one_per_day: true,
  expiry_days: 60,
  tiers: [],
  receipt_qr: true
};

/** Shares the Table QR overview: the programme arrives in the POS's Table QR snapshot. */
const key = (storeId: string) => ['owner', 'store', storeId, 'table-qr'];

const ERRORS: Record<string, string> = {
  addon_required: 'Add Loyalty from the Marketplace first.',
  owner_only: 'Only the café owner can change the programme.',
  table_qr_not_synced: 'The POS has not sent Table QR yet.',
  no_pos_device: 'This café has no POS connected to Restrovia Cloud.'
};

function problem(err: unknown): string {
  if (err instanceof ApiError && err.body.error && ERRORS[err.body.error]) {
    return ERRORS[err.body.error];
  }
  return errorMessage(err);
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <div className='bg-muted text-muted-foreground rounded-lg border p-3 text-sm' role='status'>
      {children}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className='space-y-1'>
      <Label>{label}</Label>
      {children}
      {hint && <p className='text-muted-foreground text-xs'>{hint}</p>}
    </div>
  );
}

const numberOr = (value: string, fallback: number) => {
  const n = Number(value);
  return value.trim() === '' || !Number.isFinite(n) ? fallback : n;
};

/** Outlet → Loyalty: the stamp card guests join from the table page. Only owners change it. */
export function LoyaltyScreen({ storeId }: { storeId: string }) {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: key(storeId),
    queryFn: () => ownerApi<Overview>(`/stores/${storeId}/table-qr`),
    refetchInterval: (query) =>
      query.state.data?.changes.some((c) => c.status === 'waiting') ? 5_000 : 60_000
  });
  const save = useMutation({
    mutationFn: (programme: LoyaltyProgramme) =>
      ownerApi(`/stores/${storeId}/table-qr/changes`, {
        method: 'POST',
        body: { actions: [{ type: 'loyalty', programme }] }
      }),
    onSuccess: () => {
      toast.success('Sent to the POS');
      void queryClient.invalidateQueries({ queryKey: key(storeId) });
    },
    onError: (err) => toast.error(problem(err))
  });

  if (isLoading) return <Skeleton className='h-64 w-full' />;
  if (error || !data) return <Note>{problem(error)}</Note>;

  const marketplace = (
    <Link className='underline' href={`/dashboard/${storeId}/marketplace`}>
      Marketplace
    </Link>
  );
  if (!data.loyalty_addon) {
    return (
      <Note>
        Loyalty is an add-on: guests join from the table page and get a stamp on every paid bill.
        Add it from the {marketplace}.
      </Note>
    );
  }
  if (!data.addon) {
    return <Note>Loyalty needs Table QR, where guests join. Add Table QR from the {marketplace}.</Note>;
  }
  if (!data.synced) {
    return <Note>The POS has not sent Table QR yet. It appears a minute after the POS is online.</Note>;
  }
  if (!data.loyalty) {
    return <Note>Update the POS to the latest version to run a loyalty card.</Note>;
  }

  const pending = data.waiting.findLast((a) => a.type === 'loyalty');
  const refused = data.changes
    .flatMap((c) => c.refused)
    .find((r) => r.action.type === 'loyalty');
  const isOwner = data.role === 'owner';
  const stored = pending?.type === 'loyalty' ? pending.programme : data.loyalty.programme;

  return (
    <div className='space-y-4'>
      {!data.online && <Note>The POS is offline. Changes wait and are made when it comes back online.</Note>}
      {pending && <Note>Waiting for the POS to save your changes.</Note>}
      {!pending && refused && <Note>The POS refused the last change: {refused.error}</Note>}
      <div className='grid gap-4 sm:grid-cols-2'>
        <Card>
          <CardHeader>
            <CardDescription>Members</CardDescription>
            <CardTitle className='text-3xl'>{data.loyalty.members}</CardTitle>
            {data.loyalty.members > 0 && (
              <Link
                className='text-sm underline'
                href={`/dashboard/${storeId}/customers?loyalty=members`}
              >
                See members
              </Link>
            )}
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Rewards ready to use</CardDescription>
            <CardTitle className='text-3xl'>{data.loyalty.rewards_ready}</CardTitle>
          </CardHeader>
        </Card>
      </div>
      <ProgrammeCard
        key={JSON.stringify(stored)}
        stored={stored}
        canEdit={isOwner && !pending}
        saving={save.isPending}
        onSave={(programme) => save.mutate(programme)}
      />
    </div>
  );
}

function ProgrammeCard({
  stored,
  canEdit,
  saving,
  onSave
}: {
  stored: LoyaltyProgramme | null | undefined;
  canEdit: boolean;
  saving: boolean;
  onSave: (programme: LoyaltyProgramme) => void;
}) {
  const [p, setP] = useState<LoyaltyProgramme>({ ...EMPTY, ...stored });
  const set = <K extends keyof LoyaltyProgramme>(k: K, v: LoyaltyProgramme[K]) =>
    setP((prev) => ({ ...prev, [k]: v }));
  const setTier = (i: number, patch: Partial<LoyaltyProgramme['tiers'][number]>) =>
    set(
      'tiers',
      p.tiers.map((t, j) => (j === i ? { ...t, ...patch } : t))
    );
  const addTier = () => {
    const last = p.tiers.at(-1)?.stamps ?? 0;
    set('tiers', [...p.tiers, { stamps: last + 5, reward: '', amount: 0 }]);
  };
  const submit = () => {
    const checked = loyaltyProgrammeSchema.safeParse(p);
    if (!checked.success) {
      toast.error(checked.error.issues[0]?.message ?? 'Check the programme');
      return;
    }
    onSave(checked.data);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Stamp card</CardTitle>
        <CardDescription>
          Guests join from the table page or a receipt QR with their name and mobile number, and get a stamp each
          time they pay a bill. Staff apply rewards on the POS when they pay.
          {!canEdit && ' Only the café owner can change it.'}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-6'>
        <div className='flex items-center gap-3'>
          <Switch
            id='loyalty-on'
            checked={p.enabled}
            disabled={!canEdit}
            onCheckedChange={(on) => set('enabled', on)}
          />
          <Label htmlFor='loyalty-on'>Guests can join and earn stamps</Label>
        </div>
        <fieldset disabled={!canEdit} className='grid gap-4 md:grid-cols-2'>
          <Field label='Programme name' hint='Shown on the guest’s card.'>
            <Input value={p.name} maxLength={60} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field label='Card colour' hint='Leave empty to use the table page colour.'>
            <div className='flex gap-2'>
              <Input
                type='color'
                className='w-14 p-1'
                value={p.colour || '#b45309'}
                onChange={(e) => set('colour', e.target.value)}
              />
              <Input
                value={p.colour}
                placeholder='#c2410c'
                maxLength={7}
                onChange={(e) => set('colour', e.target.value.trim())}
              />
            </div>
          </Field>
          <Field label='Minimum bill for a stamp' hint='0 gives a stamp for any paid bill.'>
            <Input
              type='number'
              min={0}
              value={p.min_bill}
              onChange={(e) => set('min_bill', numberOr(e.target.value, 0))}
            />
          </Field>
          <Field label='Reward expiry (days)' hint='Empty for rewards that never expire.'>
            <Input
              type='number'
              min={1}
              value={p.expiry_days ?? ''}
              onChange={(e) =>
                set('expiry_days', e.target.value.trim() === '' ? null : numberOr(e.target.value, 60))
              }
            />
          </Field>
          <div className='flex items-center gap-3 md:col-span-2'>
            <Switch
              id='loyalty-daily'
              checked={p.one_per_day}
              disabled={!canEdit}
              onCheckedChange={(on) => set('one_per_day', on)}
            />
            <Label htmlFor='loyalty-daily'>At most one stamp a day for each guest</Label>
          </div>
          <div className='flex items-start gap-3 md:col-span-2'>
            <Switch
              id='loyalty-receipt'
              checked={p.receipt_qr}
              disabled={!canEdit}
              onCheckedChange={(on) => set('receipt_qr', on)}
            />
            <div className='space-y-1'>
              <Label htmlFor='loyalty-receipt'>Print a stamp QR after the receipt</Label>
              <p className='text-muted-foreground text-xs'>
                For takeaway and counter guests: a small slip after the receipt of a bill with no
                member. The guest scans it within 3 days to join or collect that bill’s stamp.
              </p>
            </div>
          </div>
        </fieldset>
        <fieldset disabled={!canEdit} className='space-y-3'>
          <Label>Rewards</Label>
          <p className='text-muted-foreground text-xs'>
            Each reward comes with the stamps shown. The last one completes the card, which then
            starts again. Staff apply the amount as a discount on the bill.
          </p>
          {p.tiers.map((tier, i) => (
            <div key={i} className='grid grid-cols-[6rem_1fr_7rem_auto] items-end gap-2'>
              <Field label='Stamps'>
                <Input
                  type='number'
                  min={1}
                  max={100}
                  value={tier.stamps}
                  onChange={(e) => setTier(i, { stamps: numberOr(e.target.value, 1) })}
                />
              </Field>
              <Field label='Reward'>
                <Input
                  value={tier.reward}
                  maxLength={60}
                  placeholder='Free coffee'
                  onChange={(e) => setTier(i, { reward: e.target.value })}
                />
              </Field>
              <Field label='Amount off'>
                <Input
                  type='number'
                  min={0}
                  value={tier.amount}
                  onChange={(e) => setTier(i, { amount: numberOr(e.target.value, 0) })}
                />
              </Field>
              <Button
                type='button'
                variant='ghost'
                onClick={() => set('tiers', p.tiers.filter((_, j) => j !== i))}
              >
                Remove
              </Button>
            </div>
          ))}
          {p.tiers.length < MAX_TIERS && (
            <Button type='button' variant='outline' size='sm' onClick={addTier}>
              Add a reward
            </Button>
          )}
        </fieldset>
        <p className='text-muted-foreground text-xs'>
          Stamps are never given for Google reviews: Google does not allow rewarded reviews.
        </p>
        {canEdit && (
          <Button type='button' onClick={submit} disabled={saving}>
            {saving ? 'Sending…' : 'Save'}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
