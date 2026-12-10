'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useMemo, useState, useRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiError, errorMessage, ownerApi } from '@/lib/api-client';
import { timeAgo } from '@/lib/display';
import type { TableQrAction, TableQrOrdering } from '@restrovia/shared';
import {
  CARD_TEMPLATES,
  CUSTOM_ID,
  CardView,
  templateStyle,
  useCardLogo,
  useCardStyle,
  useCardWords,
  FOOTER_LAYOUTS,
  HEADLINES,
  HINT,
  HINT_LAYOUTS,
  STEPS,
  type CardWords,
  type CardLogo,
  type CardStyle
} from './card-style';
import {
  DOT_LABELS,
  EYE_LABELS,
  PUPIL_LABELS,
  QR_PRESETS,
  qrDataUrl,
  qrFile,
  tooLight,
  useQrStyle,
  type QrStyle
} from './qr-style';
import { LOGO, readImage, TablePageEditor, type TablePage, type TablePagePart } from './table-page';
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
      design: { header?: string; footer?: string; accent?: string; wifi?: string; logo?: string };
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
  design: CardDesign,
  style: CardStyle,
  logo: ShownLogo,
  qrStyle: QrStyle,
  words: CardWords
) {
  const win = window.open('', '_blank');
  if (!win) {
    toast.error('Allow pop-ups for this site to print the cards.');
    return;
  }
  const cards = await Promise.all(
    codes.map(async (code) => {
      const values = {
        table_name: code.kind === 'counter' ? 'Counter' : code.label,
        store_name: storeName,
        url: code.link!
      };
      const qr = await qrDataUrl(code.link!, qrStyle, qrLevel(logo), 640);
      return `<div class="card">${renderToStaticMarkup(
        <CardView style={style} text={cardText(values, storeName, design, qr, logo, words)} />
      )}</div>`;
    })
  );
  win.document.write(`<!doctype html><html><head><title>Table QR cards</title><style>
    @page { size: A4; margin: 10mm; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; }
    .sheet { display: grid; grid-template-columns: 80mm 80mm; gap: 8mm; justify-content: center; }
    .card { break-inside: avoid; font-size: 14pt; }
  </style></head><body><div class="sheet">${cards.join('')}</div></body></html>`);
  win.document.close();
  win.addEventListener('load', () => win.print());
}

const fileSafe = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'table';

function saveFile(href: string, name: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
}

/** Downloads the QR code for one table, in its chosen look but with no card or text. */
async function exportQr(code: Code, storeName: string, format: 'png' | 'svg', qrStyle: QrStyle) {
  const name = `${fileSafe(storeName)}-${fileSafe(code.kind === 'counter' ? 'Counter' : code.label)}-qr.${format}`;
  try {
    const url = URL.createObjectURL(await qrFile(code.link!, qrStyle, format));
    saveFile(url, name);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function exportQrs(codes: Code[], storeName: string, qrStyle: QrStyle) {
  for (const code of codes) {
    await exportQr(code, storeName, 'png', qrStyle);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

function cardText(
  values: { table_name: string; store_name: string; url: string },
  storeName: string,
  design: CardDesign,
  qr: string | null,
  logo: ShownLogo,
  words: CardWords
) {
  return {
    store: words.store ?? storeName,
    header: fill(words.header ?? suggestedHeader(design), values),
    hint: words.hint ?? HINT,
    steps: words.steps ?? STEPS,
    table: values.table_name,
    footer: fill(words.footer ?? suggestedFooter(design), values),
    qr,
    alt: `QR code for ${values.table_name}`,
    logo: logo.src,
    logoInQr: logo.inQr
  };
}

const suggestedHeader = (design: CardDesign) => design.header || HEADLINES[0];
const suggestedFooter = (design: CardDesign) => design.footer || '{table_name}';

type ShownLogo = { src: string; inQr: boolean };

/** A logo over the code hides part of it, so it needs the highest error correction. */
const qrLevel = (logo: ShownLogo) => (logo.src && logo.inQr ? 'H' : 'M');

type CardDesign = { header?: string; footer?: string; accent?: string; wifi?: string; logo?: string };

const SWATCH = ['bg', 'ink', 'accent'] as const;
const SWATCH_LABEL = { bg: 'Card', ink: 'Text', accent: 'Highlight' } as const;

function Line({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className='flex items-center gap-2 text-sm'>
      <span className='w-24 shrink-0'>{label}</span>
      <Input aria-label={label} value={value} maxLength={40} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Pick<T extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <label className='flex items-center gap-2'>
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className='bg-background rounded-md border px-2 py-1'
      >
        {(Object.entries(options) as [T, string][]).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Card design: pick a ready-made card or make your own, with the real QR code shown live. */
function CardDesignDialog({
  code,
  storeName,
  design,
  style,
  onStyle,
  logo,
  onLogo,
  fallbackLogo,
  qrStyle,
  onQrStyle,
  words,
  onWords,
  onClose
}: {
  code: Code | null;
  storeName: string;
  design: CardDesign;
  style: CardStyle;
  onStyle: (style: CardStyle) => void;
  logo: CardLogo;
  onLogo: (logo: CardLogo) => boolean;
  /** The café's own logo, used until one is chosen here. */
  fallbackLogo: string;
  qrStyle: QrStyle;
  onQrStyle: (style: QrStyle) => void;
  words: CardWords;
  onWords: (words: CardWords) => boolean;
  onClose: () => void;
}) {
  const shown = { src: logo.src ?? fallbackLogo, inQr: logo.inQr };
  const level = qrLevel(shown);
  const fileInput = useRef<HTMLInputElement>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const src = await readImage(file, LOGO);
      if (!onLogo({ ...logo, src })) toast.error('This browser could not save the logo.');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const [qr, setQr] = useState<{ link: string; src: string } | null>(null);
  const link = code?.link ?? null;
  useEffect(() => {
    if (!link) return;
    let live = true;
    qrDataUrl(link, qrStyle, level, 480).then(
      (src) => live && setQr({ link, src }),
      () => live && setQr(null)
    );
    return () => {
      live = false;
    };
  }, [link, level, qrStyle]);

  const values = {
    table_name: code?.kind === 'counter' ? 'Counter' : (code?.label ?? ''),
    store_name: storeName,
    url: link ?? ''
  };
  const custom = (patch: Partial<CardStyle>) => onStyle({ ...style, ...patch, template: CUSTOM_ID });
  return (
    <Dialog open={!!code} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[92vh] overflow-y-auto sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>Card design · {values.table_name}</DialogTitle>
          <DialogDescription>
            Pick a ready-made card or make your own. Printing uses this design. It is saved in this
            browser.
          </DialogDescription>
        </DialogHeader>
        <div className='mx-auto w-64' style={{ fontSize: 16 }}>
          <CardView
            style={style}
            text={cardText(values, storeName, design, qr?.link === link ? qr.src : null, shown, words)}
          />
        </div>
        {link && (
          <a className='text-muted-foreground truncate text-center text-xs underline' href={link} target='_blank' rel='noreferrer'>
            Open the table page
          </a>
        )}
        {code && link && (
          <div className='flex flex-wrap items-center justify-center gap-2'>
            <span className='text-muted-foreground text-xs'>QR code only, no card:</span>
            <Button size='sm' variant='outline' onClick={() => void exportQr(code, storeName, 'png', qrStyle)}>
              Download PNG
            </Button>
            <Button size='sm' variant='outline' onClick={() => void exportQr(code, storeName, 'svg', qrStyle)}>
              Download SVG
            </Button>
          </div>
        )}
        <div className='space-y-3'>
          <div className='flex items-center justify-between'>
            <p className='text-sm font-medium'>Card text</p>
            <Button size='sm' variant='ghost' onClick={() => onWords({})}>
              Reset text
            </Button>
          </div>
          <Line label='Headline' value={words.header ?? suggestedHeader(design)} onChange={(header) => onWords({ ...words, header })} />
          <div className='flex flex-wrap gap-1.5'>
            {HEADLINES.map((h) => (
              <Button key={h} size='sm' variant='outline' className='h-7 rounded-full text-xs' onClick={() => onWords({ ...words, header: h })}>
                {h}
              </Button>
            ))}
          </div>
          <Line label='Café name' value={words.store ?? storeName} onChange={(store) => onWords({ ...words, store })} />
          {HINT_LAYOUTS.includes(style.layout) && (
            <Line label='Small line' value={words.hint ?? HINT} onChange={(hint) => onWords({ ...words, hint })} />
          )}
          {FOOTER_LAYOUTS.includes(style.layout) && (
            <Line label='Bottom text' value={words.footer ?? suggestedFooter(design)} onChange={(footer) => onWords({ ...words, footer })} />
          )}
          {style.layout === 'steps' &&
            (words.steps ?? STEPS).map((step, i, steps) => (
              <Line
                // eslint-disable-next-line react/no-array-index-key
                key={i}
                label={`Step ${i + 1}`}
                value={step}
                onChange={(next) => onWords({ ...words, steps: steps.map((s, j) => (j === i ? next : s)) })}
              />
            ))}
          <p className='text-muted-foreground text-xs'>
            {'{table_name}'} is replaced by each table&apos;s number. Leave a line empty to hide it.
          </p>
        </div>
        <div className='space-y-3'>
          <p className='text-sm font-medium'>QR code style</p>
          <div className='flex flex-wrap gap-2'>
            {QR_PRESETS.map((p) => (
              <Button
                key={p.id}
                size='sm'
                variant='outline'
                aria-pressed={JSON.stringify(p.style) === JSON.stringify(qrStyle)}
                className='aria-pressed:ring-primary aria-pressed:ring-2'
                onClick={() => onQrStyle(p.style)}
              >
                {p.name}
              </Button>
            ))}
          </div>
          <div className='flex flex-wrap items-center gap-4 text-sm'>
            <Pick label='Pattern' value={qrStyle.dots} options={DOT_LABELS} onChange={(dots) => onQrStyle({ ...qrStyle, dots })} />
            <Pick label='Corner frame' value={qrStyle.eye} options={EYE_LABELS} onChange={(eye) => onQrStyle({ ...qrStyle, eye })} />
            <Pick label='Corner centre' value={qrStyle.pupil} options={PUPIL_LABELS} onChange={(pupil) => onQrStyle({ ...qrStyle, pupil })} />
          </div>
          <div className='flex flex-wrap items-center gap-4 text-sm'>
            {(
              [
                ['colour', 'Code'],
                ['eyeColour', 'Corners']
              ] as const
            ).map(([field, label]) => (
              <label key={field} className='flex items-center gap-2'>
                <input
                  type='color'
                  aria-label={`QR ${label.toLowerCase()} colour`}
                  value={qrStyle[field]}
                  onChange={(e) => onQrStyle({ ...qrStyle, [field]: e.target.value })}
                  className='size-8 cursor-pointer rounded border bg-transparent p-0'
                />
                {label}
              </label>
            ))}
            <div className='flex items-center gap-2'>
              <Switch
                aria-label='Gradient'
                checked={!!qrStyle.fade}
                onCheckedChange={(on) => onQrStyle({ ...qrStyle, fade: on ? '#0f766e' : '' })}
              />
              Gradient
            </div>
            {qrStyle.fade && (
              <input
                type='color'
                aria-label='QR gradient end colour'
                value={qrStyle.fade}
                onChange={(e) => onQrStyle({ ...qrStyle, fade: e.target.value })}
                className='size-8 cursor-pointer rounded border bg-transparent p-0'
              />
            )}
          </div>
          {tooLight(qrStyle) && (
            <p className='text-destructive text-xs' role='alert'>
              These colours are too light for phone cameras. Pick darker ones.
            </p>
          )}
        </div>
        <div className='space-y-2'>
          <p className='text-sm font-medium'>Logo</p>
          <div className='flex flex-wrap items-center gap-3'>
            {shown.src && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shown.src} alt='Your logo' className='size-12 rounded-md border bg-white object-contain p-1' />
            )}
            <Button size='sm' variant='outline' onClick={() => fileInput.current?.click()}>
              {shown.src ? 'Change logo' : 'Upload logo'}
            </Button>
            <input
              ref={fileInput}
              type='file'
              aria-label='Logo file'
              accept='image/png,image/jpeg,image/webp'
              className='hidden'
              onChange={(e) => {
                void pick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            {shown.src && (
              <>
                <Button size='sm' variant='ghost' onClick={() => onLogo({ ...logo, src: '' })}>
                  Remove
                </Button>
                <div className='flex items-center gap-2 text-sm'>
                  <Switch aria-label='Logo inside the QR code' checked={logo.inQr} onCheckedChange={(on) => onLogo({ ...logo, inQr: on })} />
                  Also inside the QR code
                </div>
              </>
            )}
          </div>
          {shown.src && logo.inQr && (
            <p className='text-muted-foreground text-xs'>Scan a printed card with your phone before printing all of them.</p>
          )}
        </div>
        <div className='space-y-2'>
          <p className='text-sm font-medium'>Ready-made cards</p>
          <div className='grid grid-cols-4 gap-2'>
            {CARD_TEMPLATES.map((t) => {
              const thumb = { ...templateStyle(t.id) };
              return (
                <button
                  key={t.id}
                  type='button'
                  aria-pressed={style.template === t.id}
                  aria-label={`${t.name}: ${t.hint}`}
                  onClick={() => onStyle(thumb)}
                  className={`rounded-lg border p-1.5 text-left text-xs ${style.template === t.id ? 'ring-primary ring-2' : ''}`}
                >
                  <span className='pointer-events-none block' style={{ fontSize: 4.2 }} aria-hidden>
                    <CardView
                      style={thumb}
                      text={cardText(values, storeName, design, qr?.link === link ? qr.src : null, shown, words)}
                    />
                  </span>
                  <span className='mt-1 block truncate font-medium'>{t.name}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className='space-y-3'>
          <p className='text-sm font-medium'>
            Make your own{style.template === CUSTOM_ID && <Badge className='ml-2' variant='secondary'>In use</Badge>}
          </p>
          <div className='flex flex-wrap gap-4'>
            {SWATCH.map((field) => (
              <label key={field} className='flex items-center gap-2 text-sm'>
                <input
                  type='color'
                  aria-label={`${SWATCH_LABEL[field]} colour`}
                  value={style[field]}
                  onChange={(e) => custom({ [field]: e.target.value })}
                  className='size-8 cursor-pointer rounded border bg-transparent p-0'
                />
                {SWATCH_LABEL[field]}
              </label>
            ))}
          </div>
          <div className='flex flex-wrap items-center gap-4 text-sm'>
            <label className='flex items-center gap-2'>
              Layout
              <select
                aria-label='Layout'
                value={style.layout}
                onChange={(e) => custom({ layout: e.target.value as CardStyle['layout'] })}
                className='bg-background rounded-md border px-2 py-1'
              >
                <option value='steps'>Steps</option>
                <option value='poster'>Poster</option>
                <option value='menu'>Bold menu</option>
                <option value='label'>Labels</option>
                <option value='arch'>Arch</option>
                <option value='wave'>Wave</option>
                <option value='ticket'>Ticket</option>
                <option value='glow'>Glow</option>
                <option value='stack'>Simple</option>
              </select>
            </label>
            <label className='flex items-center gap-2'>
              Corners
              <input
                type='range'
                min={0}
                max={32}
                aria-label='Corner roundness'
                value={style.radius}
                onChange={(e) => custom({ radius: Number(e.target.value) })}
              />
            </label>
          </div>
          {style.layout === 'stack' && (
            <div className='flex flex-wrap items-center gap-4 text-sm'>
              <label className='flex items-center gap-2'>
                Border
                <select
                  aria-label='Border'
                  value={style.frame}
                  onChange={(e) => custom({ frame: e.target.value as CardStyle['frame'] })}
                  className='bg-background rounded-md border px-2 py-1'
                >
                  <option value='none'>None</option>
                  <option value='thin'>Thin line</option>
                  <option value='dashed'>Dashed</option>
                  <option value='solid'>Coloured</option>
                </select>
              </label>
              <div className='flex items-center gap-2'>
                <Switch aria-label='Coloured header band' checked={style.band} onCheckedChange={(on) => custom({ band: on })} />
                Header band
              </div>
              <div className='flex items-center gap-2'>
                <Switch aria-label='White panel behind the code' checked={style.panel} onCheckedChange={(on) => custom({ panel: on })} />
                Panel behind code
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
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
  const [previewing, setPreviewing] = useState<Code | null>(null);
  const [cardStyle, setCardStyle] = useCardStyle(storeId);
  const [cardLogo, setCardLogo] = useCardLogo(storeId);
  const [qrStyle, setQrStyle] = useQrStyle(storeId);
  const [cardWords, setCardWords] = useCardWords(storeId);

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

  const fallbackLogo = (data.synced && (data.design.logo || data.page?.logo)) || '';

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
          <Button
            size='sm'
            variant='ghost'
            aria-label={`Preview the card for ${title}`}
            disabled={!printable(code)}
            onClick={() => setPreviewing(code)}
          >
            Preview
          </Button>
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
            onClick={() => void printCards(toPrint, data.store_name, data.design, cardStyle, { src: cardLogo.src ?? fallbackLogo, inQr: cardLogo.inQr }, qrStyle, cardWords)}
          >
            Print {toPrint.length > 0 ? toPrint.length : ''} cards
          </Button>
          <Button
            variant='outline'
            disabled={toPrint.length === 0}
            onClick={() => void exportQrs(toPrint, data.store_name, qrStyle)}
          >
            Export {toPrint.length > 0 ? toPrint.length : ''} QR only
          </Button>
          <Button
            variant='outline'
            disabled={!data.codes.some((c) => printable(c))}
            onClick={() => setPreviewing(data.codes.find((c) => printable(c)) ?? null)}
          >
            Card design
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

      <CardDesignDialog
        code={previewing}
        storeName={data.store_name}
        design={data.design}
        style={cardStyle}
        onStyle={setCardStyle}
        logo={cardLogo}
        onLogo={setCardLogo}
        fallbackLogo={fallbackLogo}
        qrStyle={qrStyle}
        onQrStyle={setQrStyle}
        words={cardWords}
        onWords={setCardWords}
        onClose={() => setPreviewing(null)}
      />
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
