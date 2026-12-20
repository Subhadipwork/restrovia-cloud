'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useMemo, useState, useRef } from 'react';
import { toast } from 'sonner';
import {
  IconArmchair,
  IconChevronDown,
  IconDots,
  IconDownload,
  IconExternalLink,
  IconHistory,
  IconLayoutGrid,
  IconList,
  IconPalette,
  IconPencil,
  IconPlus,
  IconPrinter,
  IconQrcode,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconX
} from '@tabler/icons-react';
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
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiError, errorMessage, ownerApi } from '@/lib/api-client';
import { timeAgo } from '@/lib/display';
import { cn } from '@/lib/utils';
import type { TableQrAction, TableQrLocation, TableQrOrdering } from '@restrovia/shared';
import {
  CARD_SIZES,
  cardPng,
  fileSafe,
  inlineImage,
  printCards,
  printPx,
  saveBlob,
  sheetFit,
  sizeOf,
  type CardSize
} from './card-export';
import {
  CARD_TEMPLATES,
  CUSTOM_ID,
  CardView,
  FONT_LABELS,
  FOOTER_LAYOUTS,
  HEADLINES,
  HINT,
  HINT_LAYOUTS,
  LABEL_LAYOUTS,
  LAYOUT_LABELS,
  PALETTES,
  PATTERN_LABELS,
  STEPS,
  TABLE_LABEL,
  templateStyle,
  useCardLogo,
  useCardStyle,
  useCardWords,
  useStored,
  type CardFont,
  type CardLayout,
  type CardLogo,
  type CardPattern,
  type CardStyle,
  type CardText,
  type CardWords
} from './card-style';
import {
  DOT_LABELS,
  EYE_LABELS,
  PLAIN_QR,
  PUPIL_LABELS,
  QR_PRESETS,
  qrDataUrl,
  qrFile,
  tooLight,
  useQrStyle,
  type QrStyle
} from './qr-style';
import { LocationCheckCard } from './location-check';
import { MenuDesignCard } from './menu-design';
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
  games_addon?: boolean;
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
      gateway: {
        connection: string;
        ordering: string;
        domain: string | null;
        location_check?: boolean;
      };
      design: { header?: string; footer?: string; accent?: string; wifi?: string; logo?: string };
      page?: Partial<TablePage> | null;
      ordering?: TableQrOrdering | null;
      rules?: TableQrRules | null;
      location?: TableQrLocation | null;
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

const tableName = (code: Code) => (code.kind === 'counter' ? 'Counter' : code.label);

/** Everything needed to draw the cards, kept together so print and download match the preview. */
type Look = {
  storeName: string;
  design: CardDesign;
  style: CardStyle;
  logo: ShownLogo;
  qrStyle: QrStyle;
  words: CardWords;
};

async function cardFor(code: Code, look: Look, qrPx: number, logo = look.logo) {
  const values = { table_name: tableName(code), store_name: look.storeName, url: code.link! };
  const qr = await qrDataUrl(code.link!, look.qrStyle, qrLevel(logo), qrPx);
  return { style: look.style, text: cardText(values, look.storeName, look.design, qr, logo, look.words) };
}

async function printMany(codes: Code[], look: Look, size: CardSize, layout: 'sheet' | 'page') {
  const cards = await Promise.all(codes.map((code) => cardFor(code, look, 800)));
  if (!printCards(cards, size, layout)) toast.error('Allow pop-ups for this site to print the cards.');
}

async function downloadCards(codes: Code[], look: Look, size: CardSize) {
  const logo = { ...look.logo, src: await inlineImage(look.logo.src) };
  const px = Math.min(2048, Math.round(printPx(size) * 0.8));
  try {
    for (const code of codes) {
      const { style, text } = await cardFor(code, look, px, logo);
      const blob = await cardPng(style, text, size);
      saveBlob(blob, `${fileSafe(look.storeName)}-${fileSafe(tableName(code))}-${size.id}.png`);
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  } catch (err) {
    toast.error((err as Error).message);
  }
}

/** Downloads the QR code for one table, in its chosen look but with no card or text. */
async function exportQr(code: Code, storeName: string, format: 'png' | 'svg', qrStyle: QrStyle) {
  const name = `${fileSafe(storeName)}-${fileSafe(tableName(code))}-qr.${format}`;
  try {
    saveBlob(await qrFile(code.link!, qrStyle, format), name);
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
): CardText {
  return {
    store: words.store ?? storeName,
    header: fill(words.header ?? suggestedHeader(design), values),
    hint: words.hint ?? HINT,
    steps: words.steps ?? STEPS,
    table: values.table_name,
    footer: fill(words.footer ?? suggestedFooter(design), values),
    label: words.label ?? TABLE_LABEL,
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

/** The paper size picked for printing and downloads, kept in this browser. */
function useCardSize(storeId: string) {
  const [raw, save] = useStored(`restrovia.table-qr.card-size.${storeId}`);
  const size = useMemo(() => {
    try {
      return sizeOf(raw ? (JSON.parse(raw) as string) : 'tent');
    } catch {
      return sizeOf('tent');
    }
  }, [raw]);
  return [size, (next: CardSize) => save(next.id)] as const;
}

/** The styled QR code for one link, drawn once and kept while the link and look stay the same. */
function useQrImage(link: string | null, style: QrStyle, level: 'M' | 'H', px: number) {
  const [qr, setQr] = useState<{ key: string; src: string } | null>(null);
  const id = link ? `${link}|${JSON.stringify(style)}|${level}|${px}` : '';
  useEffect(() => {
    if (!link) return;
    let live = true;
    qrDataUrl(link, style, level, px).then(
      (src) => live && setQr({ key: id, src }),
      () => live && setQr(null)
    );
    return () => {
      live = false;
    };
    // `id` already covers every input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return qr?.key === id ? qr.src : null;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className='space-y-1.5'>
      <p className='text-muted-foreground text-xs font-medium tracking-wide uppercase'>{label}</p>
      {children}
    </div>
  );
}

function Line({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className='grid gap-1 text-sm'>
      <span className='text-muted-foreground text-xs'>{label}</span>
      <Input aria-label={label} value={value} maxLength={40} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** A row of pill buttons, one pressed. */
function Chips<T extends string>({
  label,
  value,
  options,
  onChange,
  styleOf
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
  styleOf?: (id: T) => React.CSSProperties;
}) {
  return (
    <div role='group' aria-label={label} className='flex flex-wrap gap-1.5'>
      {(Object.entries(options) as [T, string][]).map(([id, name]) => (
        <button
          key={id}
          type='button'
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          style={styleOf?.(id)}
          className={cn(
            'hover:bg-muted rounded-full border px-3 py-1 text-xs transition-colors',
            value === id && 'border-primary bg-primary/10 text-primary hover:bg-primary/15'
          )}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

function Colour({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className='hover:bg-muted flex items-center gap-2 rounded-lg border py-1 pr-3 pl-1 text-sm'>
      <input
        type='color'
        aria-label={`${label} colour`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className='size-7 cursor-pointer rounded-md border-0 bg-transparent p-0'
      />
      {label}
    </label>
  );
}

const FONT_SAMPLE: Record<CardFont, string> = {
  bold: "'Arial Black',Arial,sans-serif",
  clean: "'Helvetica Neue',Arial,sans-serif",
  serif: 'Georgia,serif',
  rounded: "'Trebuchet MS',Verdana,sans-serif",
  mono: 'ui-monospace,Menlo,monospace'
};

/** Card design: a live preview on the left and every option, grouped in tabs, on the right. */
function CardDesignDialog({
  code,
  codes,
  onCode,
  look,
  onStyle,
  logo,
  onLogo,
  onQrStyle,
  onWords,
  size,
  onSize,
  onClose
}: {
  code: Code | null;
  /** Every printable code, so the preview can switch table. */
  codes: Code[];
  onCode: (code: Code) => void;
  look: Look;
  onStyle: (style: CardStyle) => void;
  logo: CardLogo;
  onLogo: (logo: CardLogo) => boolean;
  onQrStyle: (style: QrStyle) => void;
  onWords: (words: CardWords) => boolean;
  size: CardSize;
  onSize: (size: CardSize) => void;
  onClose: () => void;
}) {
  const { storeName, design, style, qrStyle, words } = look;
  const shown = look.logo;
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const src = await readImage(file, LOGO);
      if (!onLogo({ ...logo, src })) toast.error('This browser could not save the logo.');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const link = code?.link ?? null;
  const qr = useQrImage(link, qrStyle, qrLevel(shown), 480);

  const values = { table_name: code ? tableName(code) : '', store_name: storeName, url: link ?? '' };
  const text = cardText(values, storeName, design, qr, shown, words);
  const custom = (patch: Partial<CardStyle>) => onStyle({ ...style, ...patch, template: CUSTOM_ID });
  const aspect = size.w / size.h;

  return (
    <Dialog open={!!code} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='flex max-h-[94vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl'>
        <DialogHeader className='border-b px-5 py-4'>
          <DialogTitle className='flex items-center gap-2'>
            <IconPalette className='text-primary size-5' />
            Card design
          </DialogTitle>
          <DialogDescription>
            Pick a ready-made card or make your own. Printing and downloads use this design. It is
            saved in this browser.
          </DialogDescription>
        </DialogHeader>
        <div className='grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,340px)_1fr] md:overflow-hidden'>
          <aside className='bg-muted/40 flex flex-col gap-4 border-b p-5 md:overflow-y-auto md:border-r md:border-b-0'>
            <div className='flex items-center gap-2'>
              <select
                aria-label='Table shown in the preview'
                value={code?.id ?? ''}
                onChange={(e) => {
                  const next = codes.find((c) => c.id === e.target.value);
                  if (next) onCode(next);
                }}
                className='bg-background h-8 min-w-0 flex-1 rounded-md border px-2 text-sm'
              >
                {codes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {tableName(c)}
                  </option>
                ))}
              </select>
              <select
                aria-label='Card size'
                value={size.id}
                onChange={(e) => onSize(sizeOf(e.target.value))}
                className='bg-background h-8 rounded-md border px-2 text-sm'
              >
                {CARD_SIZES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className='mx-auto w-full max-w-[260px] drop-shadow-xl' style={{ fontSize: 16.25 }}>
              <CardView style={style} text={text} aspect={aspect} />
            </div>
            <p className='text-muted-foreground text-center text-xs'>
              {size.name} · {size.hint}
            </p>
            {code && link && (
              <div className='grid gap-2'>
                <Button
                  size='sm'
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await downloadCards([code], look, size);
                    setBusy(false);
                  }}
                >
                  <IconDownload />
                  {busy ? 'Drawing the card…' : `Download card (${size.name}, PNG)`}
                </Button>
                <div className='grid grid-cols-2 gap-2'>
                  <Button size='sm' variant='outline' onClick={() => void exportQr(code, storeName, 'png', qrStyle)}>
                    QR only · PNG
                  </Button>
                  <Button size='sm' variant='outline' onClick={() => void exportQr(code, storeName, 'svg', qrStyle)}>
                    QR only · SVG
                  </Button>
                </div>
                <a
                  className='text-muted-foreground hover:text-foreground inline-flex items-center justify-center gap-1 text-xs underline'
                  href={link}
                  target='_blank'
                  rel='noreferrer'
                >
                  Open the table page <IconExternalLink className='size-3' />
                </a>
              </div>
            )}
          </aside>

          <Tabs defaultValue='templates' className='flex min-h-0 flex-col p-5 md:overflow-hidden'>
            <TabsList className='w-full flex-wrap justify-start'>
              <TabsTrigger value='templates'>Templates</TabsTrigger>
              <TabsTrigger value='text'>Text</TabsTrigger>
              <TabsTrigger value='style'>Colours &amp; style</TabsTrigger>
              <TabsTrigger value='qr'>QR code</TabsTrigger>
              <TabsTrigger value='logo'>Logo</TabsTrigger>
            </TabsList>
            <div className='min-h-0 flex-1 pt-4 md:overflow-y-auto md:pr-1'>
              <TabsContent value='templates'>
                <div className='grid grid-cols-3 gap-3 sm:grid-cols-4'>
                  {CARD_TEMPLATES.map((t) => {
                    const thumb = templateStyle(t.id);
                    const on = style.template === t.id;
                    return (
                      <button
                        key={t.id}
                        type='button'
                        aria-pressed={on}
                        aria-label={`${t.name}: ${t.hint}`}
                        onClick={() => onStyle(thumb)}
                        className={cn(
                          'group hover:border-primary/60 rounded-xl border p-2 text-left text-xs transition-all',
                          on && 'border-primary ring-primary/30 ring-2'
                        )}
                      >
                        <span className='pointer-events-none block transition-transform group-hover:-translate-y-0.5' style={{ fontSize: 5.4 }} aria-hidden>
                          <CardView style={thumb} text={text} />
                        </span>
                        <span className='mt-1.5 block truncate font-medium'>{t.name}</span>
                        <span className='text-muted-foreground block truncate'>{t.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </TabsContent>

              <TabsContent value='text' className='space-y-4'>
                <div className='flex items-center justify-between'>
                  <p className='text-muted-foreground text-xs'>
                    {'{table_name}'} is replaced by each table&apos;s name. Leave a line empty to hide it.
                  </p>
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
                <div className='grid gap-3 sm:grid-cols-2'>
                  <Line label='Café name' value={words.store ?? storeName} onChange={(store) => onWords({ ...words, store })} />
                  {HINT_LAYOUTS.includes(style.layout) && (
                    <Line label='Small line' value={words.hint ?? HINT} onChange={(hint) => onWords({ ...words, hint })} />
                  )}
                  {FOOTER_LAYOUTS.includes(style.layout) && (
                    <Line label='Bottom text' value={words.footer ?? suggestedFooter(design)} onChange={(footer) => onWords({ ...words, footer })} />
                  )}
                  {LABEL_LAYOUTS.includes(style.layout) && (
                    <Line label='Word above the table' value={words.label ?? TABLE_LABEL} onChange={(label) => onWords({ ...words, label })} />
                  )}
                </div>
                {style.layout === 'steps' && (
                  <div className='grid gap-3 sm:grid-cols-3'>
                    {(words.steps ?? STEPS).map((step, i, steps) => (
                      <Line
                        // eslint-disable-next-line react/no-array-index-key
                        key={i}
                        label={`Step ${i + 1}`}
                        value={step}
                        onChange={(next) => onWords({ ...words, steps: steps.map((s, j) => (j === i ? next : s)) })}
                      />
                    ))}
                  </div>
                )}
              </TabsContent>

              <TabsContent value='style' className='space-y-5'>
                {style.template === CUSTOM_ID ? (
                  <Badge variant='secondary'>Your own design is in use</Badge>
                ) : (
                  <p className='text-muted-foreground text-xs'>Changing anything here turns the card into your own design.</p>
                )}
                <Field label='Colour sets'>
                  <div className='grid grid-cols-4 gap-2'>
                    {PALETTES.map((p) => (
                      <button
                        key={p.name}
                        type='button'
                        aria-label={`${p.name} colours`}
                        onClick={() => custom({ bg: p.bg, ink: p.ink, accent: p.accent })}
                        className='hover:border-primary/60 overflow-hidden rounded-lg border text-left text-xs'
                      >
                        <span className='flex h-8' aria-hidden>
                          <span className='flex-[2]' style={{ background: p.bg }} />
                          <span className='flex-1' style={{ background: p.ink }} />
                          <span className='flex-1' style={{ background: p.accent }} />
                        </span>
                        <span className='block px-2 py-1'>{p.name}</span>
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label='Your colours'>
                  <div className='flex flex-wrap gap-2'>
                    {SWATCH.map((field) => (
                      <Colour key={field} label={SWATCH_LABEL[field]} value={style[field]} onChange={(v) => custom({ [field]: v })} />
                    ))}
                  </div>
                </Field>
                <Field label='Layout'>
                  <Chips<CardLayout> label='Layout' value={style.layout} options={LAYOUT_LABELS} onChange={(layout) => custom({ layout })} />
                </Field>
                <Field label='Font'>
                  <Chips<CardFont>
                    label='Font'
                    value={style.font}
                    options={FONT_LABELS}
                    onChange={(font) => custom({ font })}
                    styleOf={(id) => ({ fontFamily: FONT_SAMPLE[id] })}
                  />
                </Field>
                <Field label='Background pattern'>
                  <Chips<CardPattern> label='Background pattern' value={style.pattern} options={PATTERN_LABELS} onChange={(pattern) => custom({ pattern })} />
                </Field>
                <Field label='Corners'>
                  <div className='flex items-center gap-3 text-sm'>
                    <span className='text-muted-foreground text-xs'>Square</span>
                    <input
                      type='range'
                      min={0}
                      max={32}
                      aria-label='Corner roundness'
                      value={style.radius}
                      onChange={(e) => custom({ radius: Number(e.target.value) })}
                      className='accent-primary flex-1'
                    />
                    <span className='text-muted-foreground text-xs'>Round</span>
                  </div>
                </Field>
                <div className='flex flex-wrap items-center gap-x-5 gap-y-3 text-sm'>
                  <div className='flex items-center gap-2'>
                    <Switch aria-label='White panel behind the code' checked={style.panel} onCheckedChange={(on) => custom({ panel: on })} />
                    Panel behind code
                  </div>
                  {style.layout === 'stack' && (
                    <>
                      <div className='flex items-center gap-2'>
                        <Switch aria-label='Coloured header band' checked={style.band} onCheckedChange={(on) => custom({ band: on })} />
                        Header band
                      </div>
                      <Chips<CardStyle['frame']>
                        label='Border'
                        value={style.frame}
                        options={{ none: 'No border', thin: 'Thin line', dashed: 'Dashed', solid: 'Coloured' }}
                        onChange={(frame) => custom({ frame })}
                      />
                    </>
                  )}
                </div>
              </TabsContent>

              <TabsContent value='qr' className='space-y-5'>
                <Field label='Ready-made looks'>
                  <div className='grid grid-cols-3 gap-2 sm:grid-cols-6'>
                    {QR_PRESETS.map((p) => (
                      <QrPreset key={p.id} name={p.name} style={p.style} on={JSON.stringify(p.style) === JSON.stringify(qrStyle)} onPick={() => onQrStyle(p.style)} />
                    ))}
                  </div>
                </Field>
                <Field label='Pattern'>
                  <Chips label='Pattern' value={qrStyle.dots} options={DOT_LABELS} onChange={(dots) => onQrStyle({ ...qrStyle, dots })} />
                </Field>
                <div className='grid gap-5 sm:grid-cols-2'>
                  <Field label='Corner frame'>
                    <Chips label='Corner frame' value={qrStyle.eye} options={EYE_LABELS} onChange={(eye) => onQrStyle({ ...qrStyle, eye })} />
                  </Field>
                  <Field label='Corner centre'>
                    <Chips label='Corner centre' value={qrStyle.pupil} options={PUPIL_LABELS} onChange={(pupil) => onQrStyle({ ...qrStyle, pupil })} />
                  </Field>
                </div>
                <Field label='Colours'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <Colour label='Code' value={qrStyle.colour} onChange={(colour) => onQrStyle({ ...qrStyle, colour })} />
                    <Colour label='Corners' value={qrStyle.eyeColour} onChange={(eyeColour) => onQrStyle({ ...qrStyle, eyeColour })} />
                    <div className='flex items-center gap-2 rounded-lg border py-1 pr-3 pl-2 text-sm'>
                      <Switch
                        aria-label='Gradient'
                        checked={!!qrStyle.fade}
                        onCheckedChange={(on) => onQrStyle({ ...qrStyle, fade: on ? '#0f766e' : '' })}
                      />
                      Gradient
                      {qrStyle.fade && (
                        <input
                          type='color'
                          aria-label='QR gradient end colour'
                          value={qrStyle.fade}
                          onChange={(e) => onQrStyle({ ...qrStyle, fade: e.target.value })}
                          className='size-7 cursor-pointer rounded-md border-0 bg-transparent p-0'
                        />
                      )}
                    </div>
                    <Button size='sm' variant='ghost' onClick={() => onQrStyle(PLAIN_QR)}>
                      Reset
                    </Button>
                  </div>
                </Field>
                {tooLight(qrStyle) && (
                  <p className='text-destructive text-xs' role='alert'>
                    These colours are too light for phone cameras. Pick darker ones.
                  </p>
                )}
              </TabsContent>

              <TabsContent value='logo' className='space-y-4'>
                <div className='flex flex-wrap items-center gap-4 rounded-xl border border-dashed p-4'>
                  {shown.src ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={shown.src} alt='Your logo' className='size-20 rounded-lg border bg-white object-contain p-1.5' />
                  ) : (
                    <div className='bg-muted text-muted-foreground flex size-20 items-center justify-center rounded-lg text-xs'>No logo</div>
                  )}
                  <div className='flex flex-wrap gap-2'>
                    <Button size='sm' variant='outline' onClick={() => fileInput.current?.click()}>
                      {shown.src ? 'Change logo' : 'Upload logo'}
                    </Button>
                    {shown.src && (
                      <Button size='sm' variant='ghost' onClick={() => onLogo({ ...logo, src: '' })}>
                        Remove
                      </Button>
                    )}
                    {logo.src !== null && (
                      <Button size='sm' variant='ghost' onClick={() => onLogo({ ...logo, src: null })}>
                        Use the café logo
                      </Button>
                    )}
                  </div>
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
                </div>
                {shown.src && (
                  <div className='flex items-center gap-2 text-sm'>
                    <Switch aria-label='Logo inside the QR code' checked={logo.inQr} onCheckedChange={(on) => onLogo({ ...logo, inQr: on })} />
                    Also put the logo in the middle of the QR code
                  </div>
                )}
                {shown.src && logo.inQr && (
                  <p className='text-muted-foreground text-xs'>Scan a printed card with your phone before printing all of them.</p>
                )}
              </TabsContent>
            </div>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function QrPreset({ name, style, on, onPick }: { name: string; style: QrStyle; on: boolean; onPick: () => void }) {
  const src = useQrImage('https://restrovia.in', style, 'M', 160);
  return (
    <button
      type='button'
      aria-pressed={on}
      onClick={onPick}
      className={cn('hover:border-primary/60 rounded-xl border p-2 text-xs', on && 'border-primary ring-primary/30 ring-2')}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt='' className='mx-auto aspect-square w-full max-w-16' />
      ) : (
        <span className='bg-muted mx-auto block aspect-square w-full max-w-16 rounded' />
      )}
      <span className='mt-1 block'>{name}</span>
    </button>
  );
}

type Output = 'print' | 'png' | 'qr';

/** Print, save as PDF or download the chosen tables' cards at a paper size. */
function ExportDialog({
  codes,
  look,
  size,
  onSize,
  onClose
}: {
  codes: Code[] | null;
  look: Look;
  size: CardSize;
  onSize: (size: CardSize) => void;
  onClose: () => void;
}) {
  const [output, setOutput] = useState<Output>('print');
  const [layout, setLayout] = useState<'sheet' | 'page'>('sheet');
  const [busy, setBusy] = useState(false);
  const sample = codes?.[0] ?? null;
  const qr = useQrImage(sample?.link ?? null, look.qrStyle, qrLevel(look.logo), 320);
  const count = codes?.length ?? 0;
  const fit = sheetFit(size);
  const fitsSheet = fit.count > 1;

  const go = async () => {
    if (!codes) return;
    setBusy(true);
    if (output === 'print') await printMany(codes, look, size, fitsSheet ? layout : 'page');
    else if (output === 'png') await downloadCards(codes, look, size);
    else await exportQrs(codes, look.storeName, look.qrStyle);
    setBusy(false);
  };

  const OUTPUTS: { id: Output; title: string; text: string; icon: React.ReactNode }[] = [
    { id: 'print', title: 'Print or PDF', text: 'Opens the print window. Choose “Save as PDF” to keep a file.', icon: <IconPrinter className='size-5' /> },
    { id: 'png', title: 'Card pictures', text: `One PNG per table at 300 dpi (${printPx(size)} px wide).`, icon: <IconDownload className='size-5' /> },
    { id: 'qr', title: 'QR code only', text: 'Just the code, no card, for your own design.', icon: <IconQrcode className='size-5' /> }
  ];

  return (
    <Dialog open={!!codes} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[94vh] overflow-y-auto sm:max-w-4xl'>
        <DialogHeader>
          <DialogTitle>
            Export {count} {count === 1 ? 'card' : 'cards'}
          </DialogTitle>
          <DialogDescription>Choose a size and how you want the cards.</DialogDescription>
        </DialogHeader>
        <div className='grid gap-5 md:grid-cols-[1fr_200px]'>
          <div className='space-y-5'>
            <Field label='How'>
              <div className='grid gap-2 sm:grid-cols-3'>
                {OUTPUTS.map((o) => (
                  <button
                    key={o.id}
                    type='button'
                    aria-pressed={output === o.id}
                    onClick={() => setOutput(o.id)}
                    className={cn(
                      'hover:border-primary/60 flex flex-col gap-1 rounded-xl border p-3 text-left',
                      output === o.id && 'border-primary bg-primary/5 ring-primary/30 ring-2'
                    )}
                  >
                    <span className='text-primary'>{o.icon}</span>
                    <span className='text-sm font-medium'>{o.title}</span>
                    <span className='text-muted-foreground text-xs'>{o.text}</span>
                  </button>
                ))}
              </div>
            </Field>
            {output !== 'qr' && (
              <Field label='Card size'>
                <div className='grid grid-cols-2 gap-2 sm:grid-cols-3'>
                  {CARD_SIZES.map((s) => (
                    <button
                      key={s.id}
                      type='button'
                      aria-label={`${s.name}, ${s.hint}`}
                      aria-pressed={size.id === s.id}
                      onClick={() => onSize(s)}
                      className={cn(
                        'hover:border-primary/60 flex items-center gap-2.5 rounded-xl border p-2.5 text-left',
                        size.id === s.id && 'border-primary bg-primary/5 ring-primary/30 ring-2'
                      )}
                    >
                      <span
                        aria-hidden
                        className='bg-muted-foreground/20 border-muted-foreground/40 shrink-0 rounded-[2px] border'
                        style={{ width: Math.round(s.w / 9), height: Math.round(s.h / 9) }}
                      />
                      <span className='min-w-0'>
                        <span className='block truncate text-sm font-medium'>{s.name}</span>
                        <span className='text-muted-foreground block truncate text-xs'>{s.hint}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </Field>
            )}
            {output === 'print' && (
              <Field label='Paper'>
                {fitsSheet ? (
                  <div className='grid gap-2 sm:grid-cols-2'>
                    {(
                      [
                        ['sheet', `Many on A4`, `${fit.count} cards per A4 sheet, with cut lines${fit.scale < 1 ? `, ${Math.round(fit.scale * 100)}% size` : ''}.`],
                        ['page', `One per page`, `Each card on its own ${size.name} page, for a print shop.`]
                      ] as const
                    ).map(([id, title, hint]) => (
                      <button
                        key={id}
                        type='button'
                        aria-pressed={layout === id}
                        onClick={() => setLayout(id)}
                        className={cn(
                          'hover:border-primary/60 rounded-xl border p-3 text-left',
                          layout === id && 'border-primary bg-primary/5 ring-primary/30 ring-2'
                        )}
                      >
                        <span className='block text-sm font-medium'>{title}</span>
                        <span className='text-muted-foreground block text-xs'>{hint}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className='text-muted-foreground text-sm'>Each card prints on its own {size.name} page.</p>
                )}
              </Field>
            )}
          </div>
          <div className='bg-muted/50 flex flex-col items-center justify-center gap-2 rounded-xl p-4'>
            {sample && output !== 'qr' && (
              <div className='w-full max-w-[160px] drop-shadow-lg' style={{ fontSize: 10 }}>
                <CardView
                  style={look.style}
                  aspect={size.w / size.h}
                  text={cardText(
                    { table_name: tableName(sample), store_name: look.storeName, url: sample.link ?? '' },
                    look.storeName,
                    look.design,
                    qr,
                    look.logo,
                    look.words
                  )}
                />
              </div>
            )}
            {sample && output === 'qr' && qr && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qr} alt='' className='w-32 rounded-lg bg-white p-2' />
            )}
            <p className='text-muted-foreground text-center text-xs'>
              {output === 'qr' ? '1024 px PNG' : `${size.name} · ${size.hint}`}
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || count === 0} onClick={() => void go()}>
            {output === 'print' ? <IconPrinter /> : <IconDownload />}
            {busy
              ? 'Preparing…'
              : output === 'print'
                ? `Print ${count} ${count === 1 ? 'card' : 'cards'}`
                : `Download ${count} ${count === 1 ? 'file' : 'files'}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A small QR code on a table tile, drawn plainly so a long list stays quick. */
function QrThumb({ code, qrStyle }: { code: Code | undefined; qrStyle: QrStyle }) {
  const live = !!code?.link && code.enabled && !code.replacing;
  const src = useQrImage(live ? code!.link : null, qrStyle, 'M', 200);
  return (
    <div
      className={cn(
        'flex aspect-square w-full items-center justify-center rounded-lg border bg-white p-1.5',
        !live && 'opacity-40'
      )}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt='' className='size-full' />
      ) : (
        <IconQrcode className='size-1/2 text-neutral-300' />
      )}
    </div>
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
    case 'location':
      return 'Location check';
    default:
      return 'A code';
  }
}

/** Recent changes in a modal, opened from a button so the page stays short. */
function ChangesDialog({
  open,
  onOpenChange,
  changes,
  tables
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  changes: Change[];
  tables: PortalTable[];
}) {
  const byId = new Map(tables.map((t) => [t.id, t]));
  const labels = {
    waiting: 'Waiting for the POS',
    applied: 'Done on the POS',
    refused: 'The POS refused it',
    expired: 'The POS was offline too long'
  } as const;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='flex max-h-[85vh] flex-col sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle>Recent changes</DialogTitle>
          <DialogDescription>
            Changes go to the POS, which makes them. A change waits up to 6 days for a POS that is
            offline.
          </DialogDescription>
        </DialogHeader>
        <div className='-mx-4 min-h-0 flex-1 divide-y overflow-y-auto border-y px-4'>
        {changes.length === 0 && (
          <p className='text-muted-foreground py-6 text-center text-sm'>
            No changes yet. Tables you add, edit or remove here, and codes you switch or replace,
            show up in this list.
          </p>
        )}
        {changes.map((change) => (
          <div key={change.change_id} className='space-y-1 py-3 text-sm'>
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
        </div>
      </DialogContent>
    </Dialog>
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

function ChangesButton({ changes, onClick }: { changes: Change[]; onClick: () => void }) {
  const waiting = changes.filter((c) => c.status === 'waiting').length;
  const refused = changes.some((c) => c.status === 'refused' || c.refused.length > 0);
  return (
    <Button variant='outline' onClick={onClick}>
      <IconHistory /> Recent changes
      {waiting > 0 ? (
        <Badge variant='secondary' className='ml-0.5 bg-amber-500/15 text-amber-600'>
          {waiting} waiting
        </Badge>
      ) : refused ? (
        <span className='bg-destructive size-2 rounded-full' aria-label='Some changes were refused' />
      ) : null}
    </Button>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: string }) {
  return (
    <div className='bg-background rounded-xl border px-4 py-3'>
      <p className='text-muted-foreground text-xs'>{label}</p>
      <p className={cn('text-2xl font-semibold tabular-nums', tone)}>{value}</p>
    </div>
  );
}

function StatusDot({ on }: { on: boolean }) {
  return <span className={cn('inline-block size-2 rounded-full', on ? 'bg-emerald-500' : 'bg-amber-500')} />;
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
  const [exporting, setExporting] = useState<Code[] | null>(null);
  const [search, setSearch] = useState('');
  const [viewRaw, setView] = useStored(`restrovia.table-qr.view.${storeId}`);
  const view: 'grid' | 'list' = viewRaw === '"list"' ? 'list' : 'grid';
  const [showRemoved, setShowRemoved] = useState(false);
  const [history, setHistory] = useState(false);
  const [cardStyle, setCardStyle] = useCardStyle(storeId);
  const [cardLogo, setCardLogo] = useCardLogo(storeId);
  const [qrStyle, setQrStyle] = useQrStyle(storeId);
  const [cardWords, setCardWords] = useCardWords(storeId);
  const [cardSize, setCardSize] = useCardSize(storeId);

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
        <ChangesButton changes={data.changes} onClick={() => setHistory(true)} />
        <ChangesDialog open={history} onOpenChange={setHistory} changes={data.changes} tables={[]} />
      </div>
    );
  }

  const look: Look = {
    storeName: data.store_name,
    design: data.design,
    style: cardStyle,
    logo: { src: cardLogo.src ?? fallbackLogo, inQr: cardLogo.inQr },
    qrStyle,
    words: cardWords
  };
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
  const printable = (code: Code | undefined): code is Code =>
    !!code && code.enabled && !!code.link && !code.replacing;
  const allPrintable = data.codes.filter(printable);
  const toPrint = data.codes.filter((c) => selected.has(c.id) && printable(c));
  const activeTables = data.tables.filter((t) => t.active).length;
  const codesOn = data.codes.filter((c) => c.enabled).length;

  const query = search.trim().toLowerCase();
  const shownFloors = floors
    .map(([floor, rows]) => [floor, query ? rows.filter((r) => r.table.number.toLowerCase().includes(query) || floor.toLowerCase().includes(query)) : rows] as const)
    .filter(([, rows]) => rows.length > 0);
  const showCounter = counter && (!query || 'counter takeaway'.includes(query));

  const toggle = (ids: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const statusOf = (code: Code | undefined, waiting?: string) =>
    waiting ??
    (code?.replacing
      ? 'New code on its way from the POS'
      : code && !code.link
        ? 'No link yet: the POS is not connected to online ordering'
        : code?.rotated_at
          ? `Replaced ${timeAgo(code.rotated_at)}`
          : '');

  const badge = (code: Code | undefined, waiting?: string) =>
    waiting || code?.replacing ? (
      <Badge variant='outline' className='border-amber-500/50 text-amber-600'>Waiting</Badge>
    ) : !code ? null : !code.link ? (
      <Badge variant='outline'>No link</Badge>
    ) : code.enabled ? (
      <Badge variant='secondary' className='bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'>On</Badge>
    ) : (
      <Badge variant='outline' className='text-muted-foreground'>Off</Badge>
    );

  const menu = (title: string, code: Code | undefined, table?: PortalTable, waiting?: string) => {
    const editable = table && !waiting?.startsWith('Waiting for the POS to add');
    if (!code && !editable) return null;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size='icon-sm' variant='ghost' aria-label={`More for ${title}`} />}>
          <IconDots />
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end' className='w-56'>
          {code && (
            <>
              <DropdownMenuItem disabled={!printable(code)} onClick={() => setPreviewing(code)}>
                <IconPalette /> Design and preview card
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!printable(code)} onClick={() => setExporting([code])}>
                <IconPrinter /> Print or download card
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!printable(code)} onClick={() => void exportQr(code, data.store_name, 'png', qrStyle)}>
                <IconQrcode /> Download QR (PNG)
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!printable(code)} onClick={() => void exportQr(code, data.store_name, 'svg', qrStyle)}>
                <IconQrcode /> Download QR (SVG)
              </DropdownMenuItem>
              {code.link && (
                <DropdownMenuItem onClick={() => window.open(code.link!, '_blank', 'noopener')}>
                  <IconExternalLink /> Open table page
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!canChange || change.isPending || code.replacing}
                onClick={() => setConfirm({ target: code.id, label: title })}
              >
                <IconRefresh /> Replace code
              </DropdownMenuItem>
            </>
          )}
          {editable && (
            <>
              <DropdownMenuItem disabled={!canChange || change.isPending} onClick={() => setEditing(table)}>
                <IconPencil /> Edit table
              </DropdownMenuItem>
              <DropdownMenuItem
                variant='destructive'
                disabled={!canChange || change.isPending || !!waiting}
                onClick={() => setRemoving(table)}
              >
                <IconTrash /> Remove table
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const codeSwitch = (title: string, code: Code | undefined) =>
    code && (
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
    );

  const pick = (title: string, code: Code | undefined) => (
    <Checkbox
      aria-label={`Select ${title} for printing`}
      disabled={!printable(code)}
      checked={!!code && selected.has(code.id)}
      onCheckedChange={(on) => code && toggle([code.id], on === true)}
    />
  );

  const tile = (title: string, code: Code | undefined, extra: string, table?: PortalTable, waiting?: string) => {
    const on = !!code && selected.has(code.id);
    const note = statusOf(code, waiting);
    return (
      <div
        key={table?.id ?? code?.id ?? title}
        className={cn(
          'bg-card group relative flex flex-col gap-2 rounded-xl border p-3 transition-shadow hover:shadow-md',
          on && 'border-primary ring-primary/25 ring-2'
        )}
      >
        <div className='flex items-center justify-between gap-2'>
          {pick(title, code)}
          {badge(code, waiting)}
        </div>
        <button
          type='button'
          disabled={!printable(code)}
          onClick={() => code && setPreviewing(code)}
          aria-label={`Preview the card for ${title}`}
          className='mx-auto w-24 disabled:cursor-default'
        >
          <QrThumb code={code} qrStyle={qrStyle} />
        </button>
        <div className='min-w-0 text-center'>
          <p className='truncate font-semibold'>{title}</p>
          <p className='text-muted-foreground truncate text-xs' title={note}>
            {[extra, note].filter(Boolean).join(' · ') || ' '}
          </p>
        </div>
        <div className='flex items-center justify-between gap-2 border-t pt-2'>
          {codeSwitch(title, code) ?? <span />}
          {menu(title, code, table, waiting)}
        </div>
      </div>
    );
  };

  const row = (title: string, code: Code | undefined, extra: string, table?: PortalTable, waiting?: string) => (
    <div
      key={table?.id ?? code?.id ?? title}
      className={cn('hover:bg-muted/50 flex items-center gap-3 px-4 py-2.5', code && selected.has(code.id) && 'bg-primary/5')}
    >
      {pick(title, code)}
      <div className='w-10 shrink-0'>
        <QrThumb code={code} qrStyle={qrStyle} />
      </div>
      <div className='min-w-0 flex-1'>
        <p className='font-medium'>{title}</p>
        <p className='text-muted-foreground truncate text-xs'>{[extra, statusOf(code, waiting)].filter(Boolean).join(' · ')}</p>
      </div>
      {badge(code, waiting)}
      {code && (
        <Button size='sm' variant='ghost' className='hidden sm:inline-flex' disabled={!printable(code)} onClick={() => setPreviewing(code)}>
          Preview
        </Button>
      )}
      {codeSwitch(title, code)}
      {menu(title, code, table, waiting)}
    </div>
  );

  const items = (list: { title: string; code?: Code; extra: string; table?: PortalTable; waiting?: string }[]) =>
    view === 'grid' ? (
      <div className='grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'>
        {list.map((i) => tile(i.title, i.code, i.extra, i.table, i.waiting))}
      </div>
    ) : (
      <div className='-mx-6 divide-y border-y'>{list.map((i) => row(i.title, i.code, i.extra, i.table, i.waiting))}</div>
    );

  const groupPick = (codes: Code[], label: string) => {
    const ids = codes.filter(printable).map((c) => c.id);
    const all = ids.length > 0 && ids.every((id) => selected.has(id));
    const some = ids.some((id) => selected.has(id));
    return (
      <Checkbox
        aria-label={`Select every table in ${label}`}
        disabled={ids.length === 0}
        checked={all}
        indeterminate={some && !all}
        onCheckedChange={(on) => toggle(ids, on === true)}
      />
    );
  };

  return (
    <div className='space-y-4 pb-24'>
      {header}

      <Card className='overflow-hidden'>
        <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-4'>
          <div className='min-w-0 space-y-2'>
            <CardTitle className='text-xl'>{data.store_name || 'Your café'}</CardTitle>
            <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs'>
              <span className='flex items-center gap-1.5'>
                <StatusDot on={connected} />
                {connected
                  ? `Online ordering at ${data.gateway.domain ?? 'your address'}`
                  : connecting
                    ? 'Connecting to online ordering…'
                    : 'Online ordering not connected'}
              </span>
              <span className='flex items-center gap-1.5'>
                <StatusDot on={data.online} />
                POS {data.online ? 'online' : 'offline'} · synced {timeAgo(data.synced_at)}
              </span>
            </div>
          </div>
          <div className='flex shrink-0 flex-wrap gap-2'>
            <Button disabled={!canChange || change.isPending} onClick={() => setAdding(true)}>
              <IconPlus /> Add tables
            </Button>
            <Button variant='outline' disabled={allPrintable.length === 0} onClick={() => setPreviewing(allPrintable[0] ?? null)}>
              <IconPalette /> Card design
            </Button>
            <ChangesButton changes={data.changes} onClick={() => setHistory(true)} />
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant='outline' aria-label='More actions' />}>
                More <IconChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent align='end' className='w-56'>
                <DropdownMenuItem disabled={allPrintable.length === 0} onClick={() => setExporting(allPrintable)}>
                  <IconPrinter /> Export every card
                </DropdownMenuItem>
                {!connected && (
                  <DropdownMenuItem
                    disabled={!canChange || change.isPending || connecting}
                    onClick={() => send([{ type: 'connect' }], 'The POS will connect to online ordering')}
                  >
                    <IconRefresh /> {connecting ? 'Connecting…' : 'Connect online ordering again'}
                  </DropdownMenuItem>
                )}
                {isOwner && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant='destructive'
                      disabled={!canChange || change.isPending}
                      onClick={() => setConfirm({ target: 'all', label: 'every table and the counter' })}
                    >
                      <IconRefresh /> Replace all codes
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </CardHeader>
        <CardContent className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
          <Stat label='Tables' value={activeTables} />
          <Stat label='Floors' value={floorNames.length || '—'} />
          <Stat label='Codes on' value={codesOn} tone='text-emerald-600 dark:text-emerald-400' />
          <Stat label='Codes off' value={data.codes.length - codesOn} tone={data.codes.length - codesOn ? 'text-amber-600' : undefined} />
        </CardContent>
      </Card>

      <div className='flex flex-wrap items-center gap-2'>
        <div className='relative min-w-48 flex-1'>
          <IconSearch className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2' />
          <Input
            aria-label='Find a table'
            placeholder='Find a table or floor'
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className='pl-8'
          />
        </div>
        <Button
          variant='outline'
          disabled={allPrintable.length === 0}
          onClick={() =>
            selected.size > 0 && allPrintable.every((c) => selected.has(c.id))
              ? setSelected(new Set())
              : setSelected(new Set(allPrintable.map((c) => c.id)))
          }
        >
          {selected.size > 0 && allPrintable.every((c) => selected.has(c.id)) ? 'Clear selection' : 'Select all'}
        </Button>
        <div role='group' aria-label='View' className='flex rounded-lg border p-0.5'>
          {(
            [
              ['grid', 'Grid', IconLayoutGrid],
              ['list', 'List', IconList]
            ] as const
          ).map(([id, label, Icon]) => (
            <Button
              key={id}
              size='icon-sm'
              variant={view === id ? 'secondary' : 'ghost'}
              aria-label={`${label} view`}
              aria-pressed={view === id}
              onClick={() => setView(id)}
            >
              <Icon />
            </Button>
          ))}
        </div>
      </div>

      {floors.length === 0 && (
        <div className='flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-12 text-center'>
          <div className='bg-primary/10 text-primary flex size-12 items-center justify-center rounded-full'>
            <IconArmchair className='size-6' />
          </div>
          <div>
            <p className='font-medium'>No tables yet</p>
            <p className='text-muted-foreground text-sm'>Add your tables, then print a QR card for each one.</p>
          </div>
          <Button disabled={!canChange || change.isPending} onClick={() => setAdding(true)}>
            <IconPlus /> Add tables
          </Button>
        </div>
      )}

      {floors.length > 0 && shownFloors.length === 0 && !showCounter && (
        <Note>No table matches “{search}”.</Note>
      )}

      {shownFloors.map(([floor, rows]) => {
        const label = floor || 'No floor';
        return (
          <Card key={floor || 'none'}>
            <CardHeader className='flex flex-row items-center justify-between gap-2'>
              <div className='flex items-center gap-3'>
                {groupPick(rows.flatMap((r) => (r.code ? [r.code] : [])), label)}
                <CardTitle className='text-base'>
                  {label}
                  <span className='text-muted-foreground ml-2 text-sm font-normal'>
                    {rows.length} {rows.length === 1 ? 'table' : 'tables'}
                  </span>
                  {floorRenames.has(floor) && (
                    <span className='text-muted-foreground ml-2 text-xs font-normal'>
                      Renaming to {floorRenames.get(floor)}, waiting for the POS
                    </span>
                  )}
                </CardTitle>
              </div>
              {floor && (
                <Button size='sm' variant='ghost' aria-label={`Rename floor ${floor}`} disabled={!canChange || change.isPending || floorRenames.has(floor)} onClick={() => setRenaming(floor)}>
                  <IconPencil /> Rename
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {items(
                rows.map(({ table, code, waiting }) => ({
                  title: table.number,
                  code,
                  extra: table.capacity ? `${table.capacity} seats` : '',
                  table,
                  waiting
                }))
              )}
            </CardContent>
          </Card>
        );
      })}

      {showCounter && (
        <Card>
          <CardHeader className='flex flex-row items-center gap-3'>
            {groupPick([counter], 'Counter and takeaway')}
            <CardTitle className='text-base'>Counter and takeaway</CardTitle>
          </CardHeader>
          <CardContent>{items([{ title: 'Counter', code: counter, extra: 'Takeaway orders' }])}</CardContent>
        </Card>
      )}

      {removed.length > 0 && (
        <Card>
          <CardHeader className='flex flex-row items-center justify-between gap-2'>
            <div>
              <CardTitle className='text-base'>Removed tables ({removed.length})</CardTitle>
              <CardDescription>A restored table gets a new code, so print its card again.</CardDescription>
            </div>
            <Button size='sm' variant='ghost' onClick={() => setShowRemoved((v) => !v)}>
              {showRemoved ? 'Hide' : 'Show'}
            </Button>
          </CardHeader>
          {showRemoved && (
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
          )}
        </Card>
      )}

      <ChangesDialog open={history} onOpenChange={setHistory} changes={data.changes} tables={data.tables} />

      {toPrint.length > 0 && (
        <div className='bg-background/95 supports-backdrop-filter:bg-background/80 fixed inset-x-0 bottom-4 z-40 mx-auto flex w-[calc(100%-2rem)] max-w-2xl flex-wrap items-center gap-2 rounded-2xl border p-2 pl-4 shadow-xl backdrop-blur'>
          <span className='text-sm font-medium'>
            {toPrint.length} selected
          </span>
          <Button size='icon-sm' variant='ghost' aria-label='Clear selection' onClick={() => setSelected(new Set())}>
            <IconX />
          </Button>
          <div className='ml-auto flex flex-wrap gap-2'>
            <Button size='sm' variant='outline' onClick={() => void exportQrs(toPrint, data.store_name, qrStyle)}>
              <IconQrcode /> QR only
            </Button>
            <Button size='sm' onClick={() => setExporting(toPrint)}>
              <IconPrinter /> Print or download cards
            </Button>
          </div>
        </div>
      )}

      <CardDesignDialog
        code={previewing}
        codes={allPrintable}
        onCode={setPreviewing}
        look={look}
        onStyle={setCardStyle}
        logo={cardLogo}
        onLogo={setCardLogo}
        onQrStyle={setQrStyle}
        onWords={setCardWords}
        size={cardSize}
        onSize={setCardSize}
        onClose={() => setPreviewing(null)}
      />
      <ExportDialog
        codes={exporting}
        look={look}
        size={cardSize}
        onSize={setCardSize}
        onClose={() => setExporting(null)}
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

/** Table QR → Ordering: what guests can do after they scan, and how the menu looks. */
export function TableQrOrderingScreen({ storeId }: { storeId: string }) {
  return (
    <SectionData storeId={storeId}>
      {(data, send, saving) => (
        <div className='flex flex-col gap-6'>
          <OrderingCard
            key={`ordering-${data.synced_at}`}
            stored={data.ordering}
            rules={data.rules}
            canEdit={data.addon && data.role === 'owner'}
            saving={saving}
            onSave={(actions) => send(actions, 'Ordering sent to the POS')}
          />
          <LocationCheckCard
            key={`location-${data.synced_at}`}
            stored={data.location}
            gatewayReady={data.gateway.location_check === true}
            canEdit={data.addon && data.role === 'owner'}
            saving={saving}
            onSave={(actions) => send(actions, 'Location check sent to the POS')}
          />
          <MenuDesignCard
            key={`menu-design-${data.synced_at}`}
            storeId={storeId}
            storeName={data.store_name}
            stored={data.page}
            gamesAddon={Boolean(data.games_addon)}
            canEdit={data.addon && data.role === 'owner'}
            saving={saving}
            onSave={(page) => send([{ type: 'page', page }], 'Menu design sent to the POS')}
          />
        </div>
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
