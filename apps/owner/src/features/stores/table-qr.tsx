'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import QRCode from 'qrcode';
import { useMemo, useState } from 'react';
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiError, errorMessage, ownerApi } from '@/lib/api-client';
import { timeAgo } from '@/lib/display';
import { TablePageCard, type TablePage } from './table-page';

type Code = {
  id: string;
  kind: 'table' | 'counter';
  table_id: string | null;
  label: string;
  enabled: boolean;
  link: string | null;
  created_at: string;
  rotated_at: string | null;
  replacing: boolean;
};

type Change = {
  change_id: string;
  actions: number;
  status: 'waiting' | 'applied' | 'refused' | 'expired';
  error: string | null;
  created_at: string;
};

type Overview = {
  addon: boolean;
  role: 'owner' | 'manager';
  online: boolean;
  changes: Change[];
} & (
  | { synced: false }
  | {
      synced: true;
      synced_at: string;
      store_name: string;
      gateway: { connection: string; ordering: string; domain: string | null };
      design: { header?: string; footer?: string; accent?: string; wifi?: string };
      page?: Partial<TablePage> | null;
      tables: { id: string; number: string; floor: string | null; capacity: number | null }[];
      codes: Code[];
    }
);

type Action =
  | { type: 'enable'; code_id: string; enabled: boolean }
  | { type: 'replace'; target: string }
  | { type: 'page'; page: TablePage };

const key = (storeId: string) => ['owner', 'store', storeId, 'table-qr'];

const ERRORS: Record<string, string> = {
  addon_required: 'Table QR is an add-on. Add it from the Marketplace first.',
  owner_only: 'Only the café owner can do that.',
  code_not_found: 'That code is no longer on the POS. Refresh the page.',
  table_qr_not_synced: 'The POS has not sent its tables yet.',
  no_pos_device: 'This café has no POS connected to Restrovia Cloud.'
};

function problem(err: unknown): string {
  if (err instanceof ApiError && err.body.error && ERRORS[err.body.error]) {
    return ERRORS[err.body.error];
  }
  return errorMessage(err);
}

function useTableQr(storeId: string) {
  return useQuery({
    queryKey: key(storeId),
    queryFn: () => ownerApi<Overview>(`/stores/${storeId}/table-qr`),
    refetchInterval: (query) =>
      query.state.data?.changes.some((c) => c.status === 'waiting') ? 5_000 : 60_000
  });
}

function useTableQrChange(storeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (actions: Action[]) =>
      ownerApi<{ change_id: string; status: 'waiting' }>(`/stores/${storeId}/table-qr/changes`, {
        method: 'POST',
        body: { actions }
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(storeId) }),
    onError: (err) => toast.error(problem(err))
  });
}

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
  );

function fill(text: string, values: { table_name: string; store_name: string; url: string }) {
  return text.replace(
    /\{(table_name|store_name|url)\}/g,
    (_, name: keyof typeof values) => values[name]
  );
}

/** Opens A4 sheets of cards (2 × 3 per page) in a new window and starts printing. */
async function printCards(
  codes: Code[],
  storeName: string,
  design: { header?: string; footer?: string; accent?: string; wifi?: string }
) {
  const win = window.open('', '_blank');
  if (!win) {
    toast.error('Allow pop-ups for this site to print the cards.');
    return;
  }
  const accent = /^#[0-9a-f]{6}$/i.test(design.accent ?? '') ? design.accent! : '#111111';
  const cards = await Promise.all(
    codes.map(async (code) => {
      const values = {
        table_name: code.kind === 'counter' ? 'Counter' : code.label,
        store_name: storeName,
        url: code.link!
      };
      const qr = await QRCode.toDataURL(code.link!, { errorCorrectionLevel: 'M', margin: 1, width: 360 });
      const header = fill(design.header || 'Scan to order', values);
      const footer = fill(design.footer || '{table_name}', values);
      return `<div class="card">
        <div class="store">${escapeHtml(storeName)}</div>
        <div class="header">${escapeHtml(header)}</div>
        <img src="${qr}" alt="" />
        <div class="footer">${escapeHtml(footer)}</div>
        ${design.wifi ? `<div class="wifi">${escapeHtml(design.wifi)}</div>` : ''}
      </div>`;
    })
  );
  win.document.write(`<!doctype html><html><head><title>Table QR cards</title><style>
    @page { size: A4; margin: 10mm; }
    body { margin: 0; font-family: system-ui, sans-serif; }
    .sheet { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; }
    .card { border: 1px dashed #bbb; border-radius: 4mm; padding: 6mm; text-align: center;
      break-inside: avoid; height: 82mm; display: flex; flex-direction: column; align-items: center;
      justify-content: center; gap: 2mm; }
    .store { font-size: 11pt; color: #555; }
    .header { font-size: 14pt; font-weight: 600; color: ${accent}; }
    .card img { width: 45mm; height: 45mm; }
    .footer { font-size: 18pt; font-weight: 700; }
    .wifi { font-size: 9pt; color: #555; }
  </style></head><body><div class="sheet">${cards.join('')}</div></body></html>`);
  win.document.close();
  win.addEventListener('load', () => win.print());
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <div className='bg-muted text-muted-foreground rounded-lg border p-3 text-sm' role='status'>
      {children}
    </div>
  );
}

function ChangesCard({ changes }: { changes: Change[] }) {
  if (changes.length === 0) return null;
  const labels = {
    waiting: 'Waiting for the POS',
    applied: 'Done on the POS',
    refused: 'The POS refused it',
    expired: 'The POS was offline too long'
  } as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent changes</CardTitle>
        <CardDescription>
          Changes go to the POS, which makes them. A change waits up to 6 days for a POS that is
          offline.
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-2'>
        {changes.map((change) => (
          <div key={change.change_id} className='flex items-center justify-between gap-3 text-sm'>
            <span>
              {change.actions} {change.actions === 1 ? 'change' : 'changes'} ·{' '}
              {timeAgo(change.created_at)}
              {change.error && <span className='text-muted-foreground'> · {change.error}</span>}
            </span>
            <Badge variant={change.status === 'applied' ? 'secondary' : 'outline'}>
              {labels[change.status]}
            </Badge>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function TableQrScreen({ storeId }: { storeId: string }) {
  const { data, isLoading, error } = useTableQr(storeId);
  const change = useTableQrChange(storeId);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ target: string; label: string } | null>(null);

  const floors = useMemo(() => {
    if (!data?.synced) return [];
    const byTable = new Map(data.codes.map((c) => [c.table_id, c]));
    const groups = new Map<string, { table: (typeof data.tables)[number]; code?: Code }[]>();
    for (const table of data.tables) {
      const floor = table.floor || 'Tables';
      groups.set(floor, [...(groups.get(floor) ?? []), { table, code: byTable.get(table.id) }]);
    }
    return [...groups.entries()];
  }, [data]);

  if (isLoading) return <Skeleton className='h-64 w-full' />;
  if (error || !data) return <Note>{problem(error)}</Note>;

  const send = (actions: Action[], done: string) =>
    change.mutate(actions, { onSuccess: () => toast.success(done) });

  const header = (
    <>
      {!data.addon && (
        <Note>
          Table QR is an add-on. Add it from the{' '}
          <Link className='underline' href={`/dashboard/${storeId}/marketplace`}>
            Marketplace
          </Link>{' '}
          to change and print codes here.
        </Note>
      )}
      {!data.online && (
        <Note>
          The POS is offline. Changes wait and are made when it comes back online.
        </Note>
      )}
    </>
  );

  if (!data.synced) {
    return (
      <div className='space-y-4'>
        {header}
        <Note>
          The POS has not sent its tables yet. They appear a minute after the POS is online with
          Table QR added.
        </Note>
        <ChangesCard changes={data.changes} />
      </div>
    );
  }

  const canChange = data.addon;
  const counter = data.codes.find((c) => c.kind === 'counter');
  const printable = (code: Code | undefined) =>
    !!code && code.enabled && !!code.link && !code.replacing;
  const toPrint = data.codes.filter((c) => selected.has(c.id) && printable(c));

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const row = (title: string, code: Code | undefined, extra?: string) => (
    <div key={code?.id ?? title} className='flex flex-wrap items-center gap-3 border-b py-2 last:border-0'>
      <Checkbox
        aria-label={`Select ${title} for printing`}
        disabled={!printable(code)}
        checked={!!code && selected.has(code.id)}
        onCheckedChange={(on) => code && toggle(code.id, on === true)}
      />
      <div className='min-w-0 flex-1'>
        <p className='font-medium'>{title}</p>
        <p className='text-muted-foreground text-xs'>
          {extra}
          {code?.replacing
            ? 'New code on its way from the POS'
            : code && !code.link
              ? 'No link yet: the POS is not connected to online ordering'
              : code?.rotated_at
                ? `Replaced ${timeAgo(code.rotated_at)}`
                : ''}
        </p>
      </div>
      {code && (
        <>
          <Switch
            aria-label={`${title} code on`}
            checked={code.enabled}
            disabled={!canChange || change.isPending}
            onCheckedChange={(on) =>
              send(
                [{ type: 'enable', code_id: code.id, enabled: on }],
                on ? `${title}: code switched on` : `${title}: code switched off`
              )
            }
          />
          <Button
            size='sm'
            variant='outline'
            disabled={!canChange || change.isPending || code.replacing}
            onClick={() => setConfirm({ target: code.id, label: title })}
          >
            Replace
          </Button>
        </>
      )}
    </div>
  );

  return (
    <div className='space-y-4'>
      {header}
      <Card>
        <CardHeader>
          <CardTitle>{data.store_name || 'Your café'}</CardTitle>
          <CardDescription>
            Online ordering:{' '}
            {data.gateway.connection === 'connected'
              ? `connected at ${data.gateway.domain ?? 'your address'}`
              : 'not connected'}{' '}
            · from the POS {timeAgo(data.synced_at)}. Add, rename or remove tables on the POS.
          </CardDescription>
        </CardHeader>
        <CardContent className='flex flex-wrap gap-2'>
          <Button
            disabled={toPrint.length === 0}
            onClick={() => void printCards(toPrint, data.store_name, data.design)}
          >
            Print {toPrint.length > 0 ? toPrint.length : ''} cards
          </Button>
          <Button
            variant='outline'
            onClick={() =>
              setSelected(new Set(data.codes.filter((c) => printable(c)).map((c) => c.id)))
            }
          >
            Select all
          </Button>
          {data.role === 'owner' && (
            <Button
              variant='outline'
              disabled={!canChange || change.isPending}
              onClick={() => setConfirm({ target: 'all', label: 'every table and the counter' })}
            >
              Replace all codes
            </Button>
          )}
        </CardContent>
      </Card>

      {floors.map(([floor, rows]) => (
        <Card key={floor}>
          <CardHeader>
            <CardTitle className='text-base'>{floor}</CardTitle>
          </CardHeader>
          <CardContent>
            {rows.map(({ table, code }) =>
              row(table.number, code, table.capacity ? `${table.capacity} seats · ` : '')
            )}
          </CardContent>
        </Card>
      ))}

      {counter && (
        <Card>
          <CardHeader>
            <CardTitle className='text-base'>Counter and takeaway</CardTitle>
          </CardHeader>
          <CardContent>{row('Counter', counter)}</CardContent>
        </Card>
      )}

      <TablePageCard
        key={data.synced_at}
        stored={data.page}
        storeName={data.store_name}
        canEdit={canChange && data.role === 'owner'}
        saving={change.isPending}
        onSave={(page) => send([{ type: 'page', page }], 'Table page sent to the POS')}
      />

      <ChangesCard changes={data.changes} />

      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace the code for {confirm?.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              Printed cards with the old code stop working as soon as the POS makes the change.
              Print new cards afterwards.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                confirm &&
                send([{ type: 'replace', target: confirm.target }], 'Sent to the POS')
              }
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
