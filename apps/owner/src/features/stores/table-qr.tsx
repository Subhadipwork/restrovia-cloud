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
import type { TableQrAction, TableQrOrdering } from '@restrovia/shared';
import { TablePageEditor, type TablePage, type TablePagePart } from './table-page';
import {
  AddTablesDialog,
  EditTableDialog,
  OrderingCard,
  RenameFloorDialog,
  type PortalTable,
  type TableQrRules
} from './table-setup';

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
  /** Changes the POS made but refused part of, with its reason. */
  refused: { action: TableQrAction; error: string }[];
  created_at: string;
};

type Overview = {
  addon: boolean;
  role: 'owner' | 'manager';
  online: boolean;
  changes: Change[];
  waiting: TableQrAction[];
} & (
  | { synced: false }
  | {
      synced: true;
      synced_at: string;
      store_name: string;
      gateway: { connection: string; ordering: string; domain: string | null };
      design: { header?: string; footer?: string; accent?: string; wifi?: string };
      page?: Partial<TablePage> | null;
      ordering?: TableQrOrdering | null;
      rules?: TableQrRules | null;
      tables: PortalTable[];
      codes: Code[];
    }
);

type Action = TableQrAction;

const key = (storeId: string) => ['owner', 'store', storeId, 'table-qr'];

const ERRORS: Record<string, string> = {
  addon_required: 'Table QR is an add-on. Add it from the Marketplace first.',
  owner_only: 'Only the café owner can do that.',
  code_not_found: 'That code is no longer on the POS. Refresh the page.',
  table_qr_not_synced: 'The POS has not sent its tables yet.',
  table_not_found: 'That table is no longer on the POS. Refresh the page.',
  table_exists: 'A table with that name already exists.',
  table_removed: 'A removed table has that name. Restore it instead.',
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

function describe(action: TableQrAction, tables: Map<string, PortalTable>): string {
  const name = (id: string) => tables.get(id)?.number ?? 'A table';
  switch (action.type) {
    case 'table.create':
      return `Add ${action.number}`;
    case 'table.update':
      return `Change ${name(action.table_id)}`;
    case 'table.remove':
      return `Remove ${name(action.table_id)}`;
    case 'table.restore':
      return `Restore ${name(action.table_id)}`;
    case 'floor.rename':
      return `Rename ${action.from}`;
    case 'connect':
      return 'Connect to online ordering';
    case 'ordering':
    case 'rules':
      return 'Ordering';
    case 'page':
      return 'Table page';
    case 'design':
      return 'Card design';
    case 'loyalty':
      return 'Loyalty card';
    default:
      return 'A code';
  }
}

function ChangesCard({ changes, tables }: { changes: Change[]; tables: PortalTable[] }) {
  const byId = new Map(tables.map((t) => [t.id, t]));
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
          <div key={change.change_id} className='space-y-1 text-sm'>
            <div className='flex items-center justify-between gap-3'>
              <span>
                {change.actions} {change.actions === 1 ? 'change' : 'changes'} ·{' '}
                {timeAgo(change.created_at)}
                {change.error && <span className='text-muted-foreground'> · {change.error}</span>}
              </span>
              <Badge variant={change.status === 'applied' ? 'secondary' : 'outline'}>
                {change.refused.length > 0
                  ? `${change.refused.length} refused by the POS`
                  : labels[change.status]}
              </Badge>
            </div>
            {change.refused.map((r, i) => (
              <p key={i} className='text-destructive text-xs'>
                {describe(r.action, byId)}: {r.error}
              </p>
            ))}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

type Row = { table: PortalTable; code?: Code; waiting?: string };

/** Groups active tables by floor, with tables the POS hasn't added yet shown as waiting. */
function floorsOf(tables: PortalTable[], codes: Code[], waiting: TableQrAction[]) {
  const byTable = new Map(codes.map((c) => [c.table_id, c]));
  const pending = new Map<string, string>();
  for (const a of waiting) {
    if (a.type === 'table.update') pending.set(a.table_id, 'Change waiting for the POS');
    if (a.type === 'table.remove') pending.set(a.table_id, 'Removal waiting for the POS');
  }
  const rows: Row[] = tables
    .filter((t) => t.active)
    .map((table) => ({ table, code: byTable.get(table.id), waiting: pending.get(table.id) }));
  const known = new Set(tables.map((t) => t.id));
  for (const a of waiting) {
    if (a.type !== 'table.create' || known.has(a.table_id)) continue;
    rows.push({
      table: { id: a.table_id, number: a.number, floor: a.floor ?? null, capacity: a.capacity ?? 4, active: true },
      waiting: 'Waiting for the POS to add it'
    });
  }
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const floor = row.table.floor ?? '';
    groups.set(floor, [...(groups.get(floor) ?? []), row]);
  }
  return [...groups.entries()].toSorted(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
}

export function TableQrScreen({ storeId }: { storeId: string }) {
  const { data, isLoading, error } = useTableQr(storeId);
  const change = useTableQrChange(storeId);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ target: string; label: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<PortalTable | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<PortalTable | null>(null);

  const synced = data?.synced ? data : null;
  const floors = useMemo(
    () => (synced ? floorsOf(synced.tables, synced.codes, synced.waiting) : []),
    [synced]
  );
  const taken = useMemo(() => {
    const names = new Map<string, PortalTable>();
    for (const t of synced?.tables ?? []) names.set(t.number, t);
    for (const a of synced?.waiting ?? []) {
      if (a.type === 'table.create') {
        names.set(a.number, { id: a.table_id, number: a.number, floor: null, capacity: null, active: true });
      }
    }
    return names;
  }, [synced]);

  if (isLoading) return <Skeleton className='h-64 w-full' />;
  if (error || !data) return <Note>{problem(error)}</Note>;

  const send = (actions: Action[], done: string, after?: () => void) =>
    change.mutate(actions, {
      onSuccess: () => {
        toast.success(done);
        after?.();
      }
    });

  const header = (
    <>
      {!data.addon && (
        <Note>
          Table QR is an add-on. Add it from the{' '}
          <Link className='underline' href={`/dashboard/${storeId}/marketplace`}>
            Marketplace
          </Link>{' '}
          to set up tables and print codes here.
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
        <ChangesCard changes={data.changes} tables={[]} />
      </div>
    );
  }

  const canChange = data.addon;
  const isOwner = data.role === 'owner';
  const floorNames = [...new Set(data.tables.map((t) => t.floor).filter((f): f is string => !!f))];
  const removed = data.tables.filter((t) => !t.active);
  const restoring = new Set(
    data.waiting.flatMap((a) => (a.type === 'table.restore' ? [a.table_id] : []))
  );
  const connecting = data.waiting.some((a) => a.type === 'connect');
  const floorRenames = new Map(
    data.waiting.flatMap((a) => (a.type === 'floor.rename' ? [[a.from, a.to] as const] : []))
  );
  const connected = data.gateway.connection === 'connected';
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

  const row = (title: string, code: Code | undefined, extra: string, table?: PortalTable, waiting?: string) => (
    <div key={table?.id ?? code?.id ?? title} className='flex flex-wrap items-center gap-3 border-b py-2 last:border-0'>
      <Checkbox
        aria-label={`Select ${title} for printing`}
        disabled={!printable(code)}
        checked={!!code && selected.has(code.id)}
        onCheckedChange={(on) => code && toggle(code.id, on === true)}
      />
      <div className='min-w-0 flex-1'>
        <p className='font-medium'>{title}</p>
        <p className='text-muted-foreground text-xs'>
          {[
            extra,
            waiting ??
              (code?.replacing
                ? 'New code on its way from the POS'
                : code && !code.link
                  ? 'No link yet: the POS is not connected to online ordering'
                  : code?.rotated_at
                    ? `Replaced ${timeAgo(code.rotated_at)}`
                    : '')
          ]
            .filter(Boolean)
            .join(' · ')}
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
            aria-label={`Replace the code for ${title}`}
            disabled={!canChange || change.isPending || code.replacing}
            onClick={() => setConfirm({ target: code.id, label: title })}
          >
            Replace
          </Button>
        </>
      )}
      {table && !waiting?.startsWith('Waiting for the POS to add') && (
        <>
          <Button size='sm' variant='ghost' aria-label={`Edit ${title}`} disabled={!canChange || change.isPending} onClick={() => setEditing(table)}>
            Edit
          </Button>
          <Button size='sm' variant='ghost' aria-label={`Remove ${title}`} disabled={!canChange || change.isPending || !!waiting} onClick={() => setRemoving(table)}>
            Remove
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
            {connected
              ? `connected at ${data.gateway.domain ?? 'your address'}`
              : connecting
                ? 'connecting, waiting for the POS'
                : 'not connected'}{' '}
            · from the POS {timeAgo(data.synced_at)}. Tables are set up here; the POS keeps the
            floor plan and seating.
          </CardDescription>
        </CardHeader>
        <CardContent className='flex flex-wrap gap-2'>
          <Button disabled={!canChange || change.isPending} onClick={() => setAdding(true)}>
            Add tables
          </Button>
          <Button
            variant='outline'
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
          {isOwner && (
            <Button
              variant='outline'
              disabled={!canChange || change.isPending}
              onClick={() => setConfirm({ target: 'all', label: 'every table and the counter' })}
            >
              Replace all codes
            </Button>
          )}
          {!connected && (
            <Button
              variant='outline'
              disabled={!canChange || change.isPending || connecting}
              onClick={() => send([{ type: 'connect' }], 'The POS will connect to online ordering')}
            >
              {connecting ? 'Connecting…' : 'Connect again'}
            </Button>
          )}
        </CardContent>
      </Card>

      {floors.length === 0 && (
        <Note>No tables yet. Add your tables, then print their QR codes.</Note>
      )}

      {floors.map(([floor, rows]) => (
        <Card key={floor || 'none'}>
          <CardHeader className='flex flex-row items-center justify-between gap-2'>
            <CardTitle className='text-base'>
              {floor || 'No floor'}
              {floorRenames.has(floor) && (
                <span className='text-muted-foreground ml-2 text-xs font-normal'>
                  Renaming to {floorRenames.get(floor)}, waiting for the POS
                </span>
              )}
            </CardTitle>
            {floor && (
              <Button size='sm' variant='ghost' aria-label={`Rename floor ${floor}`} disabled={!canChange || change.isPending || floorRenames.has(floor)} onClick={() => setRenaming(floor)}>
                Rename floor
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {rows.map(({ table, code, waiting }) =>
              row(table.number, code, table.capacity ? `${table.capacity} seats` : '', table, waiting)
            )}
          </CardContent>
        </Card>
      ))}

      {counter && (
        <Card>
          <CardHeader>
            <CardTitle className='text-base'>Counter and takeaway</CardTitle>
          </CardHeader>
          <CardContent>{row('Counter', counter, '')}</CardContent>
        </Card>
      )}

      {removed.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className='text-base'>Removed tables</CardTitle>
            <CardDescription>A restored table gets a new code, so print its card again.</CardDescription>
          </CardHeader>
          <CardContent>
            {removed.map((table) => (
              <div key={table.id} className='flex items-center justify-between gap-3 border-b py-2 last:border-0'>
                <span className='text-sm'>
                  {table.number}
                  {table.floor && <span className='text-muted-foreground'> · {table.floor}</span>}
                </span>
                <Button
                  size='sm'
                  variant='outline'
                  aria-label={`Restore ${table.number}`}
                  disabled={!canChange || change.isPending || restoring.has(table.id)}
                  onClick={() =>
                    send([{ type: 'table.restore', table_id: table.id }], `${table.number} will be restored on the POS`)
                  }
                >
                  {restoring.has(table.id) ? 'Waiting for the POS' : 'Restore'}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <ChangesCard changes={data.changes} tables={data.tables} />

      <AddTablesDialog
        key={adding ? 'adding' : 'closed'}
        open={adding}
        onOpenChange={setAdding}
        floors={floorNames}
        taken={taken}
        saving={change.isPending}
        onAdd={(actions) =>
          send(
            actions,
            actions.length === 1 ? 'Table sent to the POS' : `${actions.length} tables sent to the POS`,
            () => setAdding(false)
          )
        }
      />
      <EditTableDialog
        key={`edit-${editing?.id ?? ''}`}
        table={editing}
        onClose={() => setEditing(null)}
        floors={floorNames}
        taken={taken}
        saving={change.isPending}
        onSave={(action) => send([action], 'Change sent to the POS', () => setEditing(null))}
      />
      <RenameFloorDialog
        key={`floor-${renaming ?? ''}`}
        floor={renaming}
        onClose={() => setRenaming(null)}
        saving={change.isPending}
        onSave={(action) => send([action], 'Floor name sent to the POS', () => setRenaming(null))}
      />

      <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.number}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its printed code stops working. The POS refuses while the table has an open order.
              You can restore it later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (removing) {
                  send([{ type: 'table.remove', table_id: removing.id }], `${removing.number} will be removed on the POS`);
                }
                setRemoving(null);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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
              onClick={() => {
                if (confirm) send([{ type: 'replace', target: confirm.target }], 'Sent to the POS');
                setConfirm(null);
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

type Synced = Extract<Overview, { synced: true }>;

/** Loads the café's Table QR for one section page, with the add-on, offline and first-sync notes. */
function SectionData({
  storeId,
  children
}: {
  storeId: string;
  children: (
    data: Synced,
    send: (actions: Action[], done: string) => void,
    saving: boolean
  ) => React.ReactNode;
}) {
  const { data, isLoading, error } = useTableQr(storeId);
  const change = useTableQrChange(storeId);
  if (isLoading) return <Skeleton className='h-64 w-full rounded-2xl' />;
  if (error || !data) return <Note>{problem(error)}</Note>;
  const send = (actions: Action[], done: string) =>
    change.mutate(actions, { onSuccess: () => toast.success(done) });
  return (
    <>
      {!data.addon && (
        <Note>
          Table QR is an add-on. Add it from the{' '}
          <Link className='underline' href={`/dashboard/${storeId}/marketplace`}>
            Marketplace
          </Link>{' '}
          to set this up.
        </Note>
      )}
      {!data.online && (
        <Note>The POS is offline. Changes wait and are made when it comes back online.</Note>
      )}
      {data.synced ? (
        children(data, send, change.isPending)
      ) : (
        <Note>
          The POS has not sent its Table QR settings yet. They appear a minute after the POS is online
          with Table QR added.
        </Note>
      )}
    </>
  );
}

/** Table QR → Ordering: what guests can do after they scan. */
export function TableQrOrderingScreen({ storeId }: { storeId: string }) {
  return (
    <SectionData storeId={storeId}>
      {(data, send, saving) => (
        <OrderingCard
          key={`ordering-${data.synced_at}`}
          stored={data.ordering}
          rules={data.rules}
          canEdit={data.addon && data.role === 'owner'}
          saving={saving}
          onSave={(actions) => send(actions, 'Ordering sent to the POS')}
        />
      )}
    </SectionData>
  );
}

/** Table QR → Design, Google review & social links, Wi-Fi or Custom links: one part of the table page. */
export function TablePageScreen({ storeId, part }: { storeId: string; part: TablePagePart }) {
  return (
    <SectionData storeId={storeId}>
      {(data, send, saving) => (
        <TablePageEditor
          key={`${part}-${data.synced_at}`}
          part={part}
          stored={data.page}
          assist={data.ordering}
          storeName={data.store_name}
          liveUrl={
            (
              data.codes.find((c) => c.kind === 'table' && c.enabled && c.link && !c.replacing) ??
              data.codes.find((c) => c.enabled && c.link && !c.replacing)
            )?.link
          }
          canEdit={data.addon && data.role === 'owner'}
          saving={saving}
          onSave={(page: TablePage, switchOn) =>
            send(
              [
                { type: 'page', page },
                ...(Object.keys(switchOn).length > 0 ? [{ type: 'ordering' as const, ordering: switchOn }] : [])
              ],
              'Sent to the POS'
            )
          }
        />
      )}
    </SectionData>
  );
}
