'use client';

import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { SectionCard, SectionEmpty } from '@/components/layout/section-page';
import { Icons } from '@/components/icons';
import { cn } from '@/lib/utils';
import {
  BUTTON_LOOK,
  ButtonIcon,
  ICON_STYLES,
  TablePagePreview,
  https,
  isDark,
  isWhatsApp,
  type IconStyle
} from './table-page-preview';

/** The POS's table page settings (shared/restrovia-table-page.ts in restrovia-pos). */
export type TablePage = {
  enabled: boolean;
  title: string;
  tagline: string;
  colour: string;
  tint: 'auto' | 'light' | 'dark';
  style: 'default' | 'classic' | 'editorial' | 'modern';
  logo: string;
  cover: string;
  buttons: string[];
  /** Missing from a POS that predates icon choice. */
  icons?: Partial<Record<string, IconStyle>>;
  custom_icons?: Partial<Record<string, string>>;
  wifi: { ssid: string; password: string; security: 'WPA' | 'WEP' | 'nopass' };
  review_url: string;
  /** Missing from a POS that predates the Location and WhatsApp buttons. */
  whatsapp?: string;
  links: { label: string; url: string }[];
  social: { instagram: string; facebook: string; youtube: string; maps: string };
  fssai: string;
};

type Assist = { call_waiter: boolean; request_bill: boolean };

const isAssist = (id: string): id is keyof Assist => id === 'call_waiter' || id === 'request_bill';

const BUTTONS: { id: string; label: string }[] = [
  { id: 'order', label: 'Order / View menu' },
  { id: 'call_waiter', label: 'Call waiter' },
  { id: 'request_bill', label: 'Request bill' },
  { id: 'wifi', label: 'Wi-Fi' },
  { id: 'review', label: 'Review us on Google' },
  { id: 'links', label: 'Your links' },
  { id: 'location', label: 'Location' },
  { id: 'whatsapp', label: 'WhatsApp' }
];

/** Added by the owner, so not part of a new page. A POS without them refuses the whole save. */
const CONTACT = ['location', 'whatsapp'];

const EMPTY: TablePage = {
  enabled: false,
  title: '',
  tagline: '',
  colour: '',
  tint: 'auto',
  style: 'default',
  logo: '',
  cover: '',
  buttons: BUTTONS.map((b) => b.id).filter((id) => !CONTACT.includes(id)),
  icons: {},
  custom_icons: {},
  wifi: { ssid: '', password: '', security: 'WPA' },
  review_url: '',
  whatsapp: '',
  links: [],
  social: { instagram: '', facebook: '', youtube: '', maps: '' },
  fssai: ''
};

const SWATCHES = ['#826A35', '#9F1239', '#7C2D12', '#14532D', '#1E3A5F', '#1C1917', '#F4EFE6', '#FFFFFF'];

const TINTS: { id: TablePage['tint']; label: string; hint: string }[] = [
  { id: 'auto', label: 'Auto', hint: 'Follows your colour' },
  { id: 'light', label: 'Light', hint: 'White buttons' },
  { id: 'dark', label: 'Dark', hint: 'Charcoal buttons' }
];

const STYLES: { id: TablePage['style']; label: string; sample: string; className: string }[] = [
  { id: 'default', label: 'Default', sample: 'Simple and clear', className: 'font-sans' },
  { id: 'classic', label: 'Classic', sample: 'Classic', className: 'font-serif [font-variant:small-caps] tracking-wide' },
  { id: 'editorial', label: 'Editorial', sample: 'Editorial', className: 'font-serif text-base' },
  { id: 'modern', label: 'Modern', sample: 'MODERN', className: 'font-sans font-bold tracking-[0.12em]' }
];

/** A row of picture-like choices that behave as radio buttons. */
function Choices<T extends string>({
  label,
  value,
  options,
  onChange,
  columns
}: {
  label: string;
  value: T;
  options: { id: T; body: React.ReactNode }[];
  onChange: (value: T) => void;
  columns: string;
}) {
  return (
    <div role='radiogroup' aria-label={label} className={cn('grid gap-2', columns)}>
      {options.map((option) => (
        <button
          key={option.id}
          type='button'
          role='radio'
          aria-checked={value === option.id}
          onClick={() => onChange(option.id)}
          className={cn(
            'rounded-xl border p-3 text-start transition-all duration-150 ease-out',
            'hover:border-foreground/30 disabled:pointer-events-none disabled:opacity-60',
            value === option.id
              ? 'border-cyan-500 bg-cyan-500/5 ring-2 ring-cyan-500/20'
              : 'bg-background'
          )}
        >
          {option.body}
        </button>
      ))}
    </div>
  );
}

/** A picture with Upload / Replace and Remove, the file input kept out of sight. */
function ImagePick({
  label,
  hint,
  src,
  round,
  onPick,
  onRemove
}: {
  label: string;
  hint: string;
  src: string;
  round?: boolean;
  onPick: (file: File | undefined) => void;
  onRemove: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className='space-y-2'>
      <Label>{label}</Label>
      <div className='flex items-center gap-4'>
        <button
          type='button'
          onClick={() => input.current?.click()}
          aria-label={src ? `Replace the ${label.toLowerCase()}` : `Upload a ${label.toLowerCase()}`}
          className={cn(
            'bg-muted/50 hover:border-foreground/30 flex shrink-0 items-center justify-center overflow-hidden border border-dashed bg-cover bg-center transition-colors',
            round ? 'size-20 rounded-full' : 'h-20 w-36 rounded-xl'
          )}
          style={src ? { backgroundImage: `url(${src})`, borderStyle: 'solid' } : undefined}
        >
          {!src && <Icons.media className='text-muted-foreground size-6' />}
        </button>
        <div className='space-y-1.5'>
          <div className='flex gap-2'>
            <Button type='button' variant='outline' size='sm' onClick={() => input.current?.click()}>
              <Icons.upload /> {src ? 'Replace' : 'Upload'}
            </Button>
            {src && (
              <Button type='button' variant='ghost' size='sm' className='text-destructive' onClick={onRemove}>
                Remove
              </Button>
            )}
          </div>
          <p className='text-muted-foreground text-xs'>{hint}</p>
        </div>
      </div>
      <input
        ref={input}
        type='file'
        hidden
        accept='image/png,image/jpeg,image/webp'
        onChange={(e) => {
          onPick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}

/** A QR code for a real table, so the owner can open the saved page on their own phone. */
function TryLive({ url }: { url: string | null | undefined }) {
  const [qr, setQr] = useState('');
  useEffect(() => {
    let live = true;
    if (url)
      void QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 1, width: 240 }).then(
        (data) => live && setQr(data)
      );
    return () => {
      live = false;
    };
  }, [url]);
  if (!url) {
    return (
      <div className='bg-card text-muted-foreground rounded-2xl border p-4 text-xs'>
        Connect online ordering under Tables &amp; QR codes to try the live page on your phone.
      </div>
    );
  }
  return (
    <div className='bg-card flex items-center gap-3 rounded-2xl border p-3 transition-shadow duration-150 hover:shadow-sm'>
      <div className='size-24 shrink-0 rounded-lg border bg-white p-1'>
        {qr && (
          <div
            role='img'
            aria-label='QR code for the live table page'
            className='size-full bg-contain bg-center bg-no-repeat'
            style={{ backgroundImage: `url(${qr})` }}
          />
        )}
      </div>
      <div className='min-w-0 space-y-1'>
        <p className='text-sm font-semibold'>Try the live experience</p>
        <p className='text-muted-foreground text-xs'>Scan to open it on your phone. It shows what is saved.</p>
        <a
          href={url}
          target='_blank'
          rel='noopener noreferrer'
          className='inline-flex items-center gap-1 text-xs font-medium text-cyan-600 hover:underline dark:text-cyan-400'
        >
          Open it here <Icons.externalLink className='size-3' />
        </a>
      </div>
    </div>
  );
}

/** The largest photo an owner can pick; it is shrunk and saved as WebP before it is stored. */
const MAX_PICK = 15 * 1024 * 1024;
/** What the POS stores for each image (shared/restrovia-table-page.ts in restrovia-pos). */
export const LOGO = { side: 512, bytes: 100 * 1024, alpha: true };
const COVER = { side: 1600, bytes: 250 * 1024, alpha: false };
type ImageFit = typeof LOGO;

const decodedBytes = (dataUrl: string) =>
  Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);

/**
 * Shrinks a picked image and saves it as WebP under the POS limit, stepping the quality and then the
 * size down until it fits. Browsers that cannot write WebP get JPEG, or PNG where transparency matters.
 */
export async function readImage(file: File, fit: ImageFit): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Use a PNG, JPEG or WebP image.');
  }
  if (file.size > MAX_PICK) throw new Error('The image must be under 15 MB.');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('The image could not be read.');
  }
  try {
    for (let side = fit.side; side >= 160; side = Math.round(side * 0.8)) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.76, 0.66]) {
        let data = canvas.toDataURL('image/webp', quality);
        if (!data.startsWith('data:image/webp')) {
          data = canvas.toDataURL(fit.alpha ? 'image/png' : 'image/jpeg', quality);
        }
        if (decodedBytes(data) <= fit.bytes) return data;
      }
    }
  } finally {
    bitmap.close();
  }
  throw new Error('This image could not be made small enough. Try another photo.');
}

/** The POS's limit for a button icon. */
const ICON = { side: 128, bytes: 20 * 1024 };

/**
 * Draws a picked image or SVG into a small square picture, so no SVG markup is ever stored or shown
 * to guests. The shape is kept and the spare space is left transparent.
 */
async function readIcon(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type)) {
    throw new Error('Use an SVG, PNG, JPEG or WebP image.');
  }
  if (file.size > MAX_PICK) throw new Error('The image must be under 15 MB.');
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode().catch(() => {
      throw new Error('The image could not be read.');
    });
    // An SVG with no size of its own fills the square.
    const width = picture.naturalWidth || ICON.side;
    const height = picture.naturalHeight || ICON.side;
    for (let side = ICON.side; side >= 64; side -= 32) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = side;
      const scale = side / Math.max(width, height);
      const [w, h] = [width * scale, height * scale];
      canvas.getContext('2d')!.drawImage(picture, (side - w) / 2, (side - h) / 2, w, h);
      let data = canvas.toDataURL('image/webp', 0.9);
      if (!data.startsWith('data:image/webp')) data = canvas.toDataURL('image/png');
      if (decodedBytes(data) <= ICON.bytes) return data;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
  throw new Error('This image could not be made small enough. Try a simpler one.');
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

export type TablePagePart = 'design' | 'social' | 'wifi' | 'links';

const SAVED: Record<TablePagePart, string> = {
  design: 'Save design',
  social: 'Save reviews and links',
  wifi: 'Save Wi-Fi',
  links: 'Save links'
};

/**
 * One part of the table page, what guests see first when they scan: its design, Google review and
 * social links, Wi-Fi, or the café's own links. Saving sends the whole page, so the other parts keep
 * what the POS has. Only owners can change it; give it a `key` that changes with each POS snapshot.
 */
export function TablePageEditor({
  part,
  stored,
  assist,
  storeName,
  liveUrl,
  canEdit,
  saving,
  onSave
}: {
  part: TablePagePart;
  stored: Partial<TablePage> | null | undefined;
  /** The Ordering switches for Call waiter and Request bill; null when the POS doesn't send them. */
  assist: Assist | null | undefined;
  storeName: string;
  /** A working table link, for the "Try the live experience" code; null before ordering is connected. */
  liveUrl?: string | null;
  canEdit: boolean;
  saving: boolean;
  onSave: (page: TablePage, switchOn: Partial<Assist>) => void;
}) {
  const [page, setPage] = useState<TablePage>({ ...EMPTY, ...stored });
  const [assistOn, setAssistOn] = useState<Assist>(assist ?? { call_waiter: true, request_bill: true });
  const [adding, setAdding] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);

  const set = <K extends keyof TablePage>(key: K, value: TablePage[K]) =>
    setPage((p) => ({ ...p, [key]: value }));
  const shown = (id: string) => page.buttons.includes(id) && (!isAssist(id) || assistOn[id]);
  const toggle = (id: string, on: boolean) => {
    if (on && isAssist(id)) setAssistOn((a) => ({ ...a, [id]: true }));
    if (on && !page.buttons.includes(id)) set('buttons', [...page.buttons, id]);
    if (!on) set('buttons', page.buttons.filter((b) => b !== id));
  };
  const save = () => {
    const switchOn: Partial<Assist> = {};
    for (const id of ['call_waiter', 'request_bill'] as const) {
      if (assist && !assist[id] && shown(id)) switchOn[id] = true;
    }
    onSave(page, switchOn);
  };
  const setIcon = (id: string, look: IconStyle) => setPage((p) => ({ ...p, icons: { ...p.icons, [id]: look } }));
  const uploadIcon = async (id: string, file: File | undefined) => {
    if (!file) return;
    try {
      const data = await readIcon(file);
      setPage((p) => ({
        ...p,
        custom_icons: { ...p.custom_icons, [id]: data },
        icons: { ...p.icons, [id]: 'custom' }
      }));
      toast.success('Icon ready. Save to publish it.', { id: 'button-icon' });
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const suggestIcons = () =>
    set('icons', Object.fromEntries(BUTTONS.map((b) => [b.id, b.id === 'review' ? 'google' : 'solid'])));
  const oldPos = !!stored && !('icons' in stored);
  const noContact = !!stored && !('whatsapp' in stored);
  const offered = BUTTONS.map((b) => b.id).filter((id) => !noContact || !CONTACT.includes(id));
  const ordered = [
    ...page.buttons.filter((id) => offered.includes(id)),
    ...offered.filter((id) => !page.buttons.includes(id))
  ];
  const contactField = (id: string) => {
    if (!CONTACT.includes(id)) return null;
    const location = id === 'location';
    const value = location ? page.social.maps : (page.whatsapp ?? '');
    const wrong = !!value && !(location ? https(value) : isWhatsApp(value));
    return (
      <div className='w-full space-y-1 pl-7'>
        <Input
          value={value}
          inputMode={location ? 'url' : 'tel'}
          aria-label={location ? 'Google Maps link' : 'WhatsApp number'}
          aria-invalid={wrong}
          placeholder={location ? 'https://maps.app.goo.gl/…' : '+91 98765 43210'}
          onChange={(e) =>
            location
              ? set('social', { ...page.social, maps: e.target.value })
              : set('whatsapp', e.target.value)
          }
        />
        <p className={cn('text-xs', wrong ? 'text-destructive' : 'text-muted-foreground')}>
          {location
            ? 'In Google Maps, open your restaurant, tap Share and copy the link.'
            : 'Start with the country code, for example +91.'}
          {!value && ' Guests see the button once this is filled in.'}
        </p>
      </div>
    );
  };
  const move = (id: string, by: number) => {
    const list = page.buttons.filter((b) => b !== id);
    const at = Math.max(0, Math.min(list.length, page.buttons.indexOf(id) + by));
    list.splice(at, 0, id);
    set('buttons', list);
  };
  const place = (id: string, before: string) => {
    if (id === before || !page.buttons.includes(before)) return;
    const list = page.buttons.filter((b) => b !== id);
    list.splice(list.indexOf(before), 0, id);
    set('buttons', list);
  };
  const image = async (key: 'logo' | 'cover', file: File | undefined, fit: ImageFit) => {
    if (!file) return;
    try {
      const data = await readImage(file, fit);
      set(key, data);
      const kind = data.slice('data:image/'.length, data.indexOf(';')).toUpperCase();
      const size = Math.round(decodedBytes(data) / 1024);
      toast.success(`Ready as ${kind}, ${size} KB. Save to publish it.`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const ownerOnly = !canEdit ? ' Only the café owner can change it.' : '';
  const saveButton = canEdit && (
    <Button disabled={saving} onClick={save}>
      {SAVED[part]}
    </Button>
  );
  const pageOff = !page.enabled && part !== 'design' && (
    <p className='text-muted-foreground rounded-xl border border-dashed px-4 py-3 text-sm'>
      The table page is off, so guests go straight to the menu and don&apos;t see this yet. Switch it
      on under Design.
    </p>
  );

  const framed = (content: React.ReactNode) => (
    <div className='grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]'>
      <div className='min-w-0 space-y-4'>{content}</div>
      <aside className='hidden space-y-4 lg:sticky lg:top-4 lg:block'>
        <TryLive url={liveUrl} />
        <div>
          <p className='mb-3 text-[11px] font-semibold tracking-[0.1em] text-cyan-600 uppercase dark:text-cyan-400'>
            Preview
          </p>
          <TablePagePreview page={page} storeName={storeName} assist={assistOn} />
          <p className='text-muted-foreground mt-3 text-xs'>
            Changes show here as you make them. Save to send them to your tables.
          </p>
        </div>
      </aside>
    </div>
  );
  const pageColour = /^#[0-9a-f]{6}$/i.test(page.colour) ? page.colour : '';

  if (part === 'design') {
    return framed(
      <>
        <SectionCard
          icon='qrcode'
          tone='cyan'
          title='Table page'
          highlight={page.enabled}
          description={`What guests see first when they scan a table or counter code.${ownerOnly}`}
          action={
            <Switch
              checked={page.enabled}
              disabled={!canEdit}
              onCheckedChange={(on) => set('enabled', on)}
              aria-label='Show the table page'
            />
          }
        >
          <p className='text-sm'>
            {page.enabled ? 'On: guests see the table page first' : 'Off: guests go straight to the menu'}
          </p>
        </SectionCard>

        <SectionCard icon='text' tone='cyan' title='Title & tagline'>
          <fieldset disabled={!canEdit} className='grid gap-4'>
            <Field
              label='Title'
              hint={`Shown at the top of the page instead of your café name. Leave it empty to show "${storeName || 'your café name'}".`}
            >
              <Input value={page.title} maxLength={60} placeholder={storeName} onChange={(e) => set('title', e.target.value)} />
            </Field>
            <Field label='Tagline' hint='Optional. Shown under the title.'>
              <Input value={page.tagline} maxLength={120} placeholder='Simply good coffee' onChange={(e) => set('tagline', e.target.value)} />
            </Field>
          </fieldset>
        </SectionCard>

        <SectionCard icon='palette' tone='cyan' title='Brand colour' description='The page takes this colour, and the buttons and text are styled to match.'>
          <fieldset disabled={!canEdit} className='space-y-3'>
            <div className='flex flex-wrap items-center gap-2'>
              {SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type='button'
                  aria-label={`Use ${swatch}`}
                  aria-pressed={pageColour.toLowerCase() === swatch.toLowerCase()}
                  onClick={() => set('colour', swatch)}
                  className={cn(
                    'size-8 rounded-full border shadow-xs transition-transform duration-150 ease-out hover:scale-110',
                    pageColour.toLowerCase() === swatch.toLowerCase() && 'ring-2 ring-cyan-500 ring-offset-2 ring-offset-background'
                  )}
                  style={{ background: swatch }}
                />
              ))}
            </div>
            <div className='flex max-w-xs items-center gap-2'>
              <input
                type='color'
                aria-label='Pick any colour'
                className='h-9 w-11 cursor-pointer rounded-md border bg-transparent p-0.5'
                value={pageColour || '#fafafa'}
                onChange={(e) => set('colour', e.target.value)}
              />
              <Input value={page.colour} placeholder='#826A35' aria-label='Colour code' className='font-mono' onChange={(e) => set('colour', e.target.value)} />
              <Button type='button' variant='ghost' size='sm' disabled={!page.colour} onClick={() => set('colour', '')}>
                Reset
              </Button>
            </div>
          </fieldset>
        </SectionCard>

        <SectionCard icon='media' tone='cyan' title='Images' description='A cover photo across the top and your logo in a circle under it.'>
          <fieldset disabled={!canEdit} className='grid gap-5 2xl:grid-cols-2'>
            <ImagePick
              label='Cover photo'
              hint='PNG, JPEG or WebP up to 15 MB. It is shrunk and saved as WebP. Wide photos work best.'
              src={page.cover}
              onPick={(file) => void image('cover', file, COVER)}
              onRemove={() => set('cover', '')}
            />
            <ImagePick
              label='Logo'
              hint='PNG, JPEG or WebP up to 15 MB. It is shrunk and saved as WebP. Square works best.'
              src={page.logo}
              round
              onPick={(file) => void image('logo', file, LOGO)}
              onRemove={() => set('logo', '')}
            />
          </fieldset>
        </SectionCard>

        <SectionCard icon='adjustments' tone='cyan' title='Button tint' description='Auto picks light buttons on a light colour and dark buttons on a dark one.'>
          <fieldset disabled={!canEdit}>
            <Choices
              label='Button tint'
              value={page.tint}
              onChange={(tint) => set('tint', tint)}
              columns='grid-cols-3'
              options={TINTS.map((tint) => {
                const bg = pageColour || '#fafafa';
                const dark = tint.id === 'dark' || (tint.id === 'auto' && isDark(bg));
                return {
                  id: tint.id,
                  body: (
                    <>
                      <span className='flex h-12 items-center rounded-lg px-2' style={{ background: bg }}>
                        <span
                          className='flex h-6 w-full items-center gap-1.5 rounded-md px-1.5 shadow-xs'
                          style={{ background: dark ? '#262626' : '#ffffff' }}
                        >
                          <span className='size-3 rounded-full bg-orange-500/40' />
                          <span className='h-1.5 w-10 rounded-full' style={{ background: dark ? '#ffffff99' : '#1c191766' }} />
                        </span>
                      </span>
                      <span className='mt-2 block text-sm font-medium'>{tint.label}</span>
                      <span className='text-muted-foreground block text-xs'>{tint.hint}</span>
                    </>
                  )
                };
              })}
            />
          </fieldset>
        </SectionCard>

        <SectionCard icon='text' tone='cyan' title='Style' description='The lettering for your title and buttons.'>
          <fieldset disabled={!canEdit}>
            <Choices
              label='Style'
              value={page.style}
              onChange={(style) => set('style', style)}
              columns='grid-cols-2'
              options={STYLES.map((style) => ({
                id: style.id,
                body: (
                  <>
                    <span className='block text-sm font-medium'>{style.label}</span>
                    <span className={cn('text-muted-foreground mt-0.5 block text-sm', style.className)}>
                      {style.sample}
                    </span>
                  </>
                )
              }))}
            />
          </fieldset>
        </SectionCard>

        <SectionCard
          icon='gripVertical'
          tone='cyan'
          title='Buttons'
          description='Switch on the buttons guests see, drag them into order and pick an icon for each.'
        >
          <fieldset disabled={!canEdit} className='space-y-2'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <p className='text-muted-foreground text-xs'>
                {oldPos ? 'Guests see your icon choices once the café’s POS has the latest Restrovia version.' : 'Not sure? Start with our suggestion.'}
              </p>
              <Button type='button' size='sm' variant='outline' onClick={suggestIcons}>
                Use suggested icons
              </Button>
            </div>
            {ordered.map((id) => {
              const on = shown(id);
              const top = CONTACT.includes(id);
              const looks = top
                ? ICON_STYLES.filter((s) => s.id !== 'plain').map((s) => (s.id === 'soft' ? { ...s, label: 'Simple' } : s))
                : ICON_STYLES;
              const look = BUTTON_LOOK[id];
              const label = BUTTONS.find((b) => b.id === id)?.label;
              return (
                <div
                  key={id}
                  draggable={canEdit && on && !top}
                  onDragStart={(e) => {
                    setDragging(id);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnter={() => dragging && on && !top && place(dragging, id)}
                  onDragOver={(e) => dragging && e.preventDefault()}
                  onDragEnd={() => setDragging(null)}
                  className={cn(
                    'bg-background flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2.5 transition-all duration-150 ease-out',
                    !on ? 'opacity-60' : !top && 'cursor-grab active:cursor-grabbing',
                    dragging === id && 'scale-[0.98] border-cyan-500 shadow-md'
                  )}
                >
                  <Icons.gripVertical className={cn('size-4 shrink-0', on && !top ? 'text-muted-foreground' : 'invisible')} />
                  {look && <ButtonIcon kind={id} look={page.icons?.[id]} src={page.custom_icons?.[id]} className='size-8' />}
                  <span className='flex-1 text-sm font-medium'>{label}</span>
                  {top ? (
                    <span className='text-muted-foreground text-xs'>Top of page</span>
                  ) : (
                    <>
                      <Button type='button' size='icon' variant='ghost' className='size-7' disabled={!on} onClick={() => move(id, -1)} aria-label={`Move ${label} up`}>
                        <Icons.chevronUp />
                      </Button>
                      <Button type='button' size='icon' variant='ghost' className='size-7' disabled={!on} onClick={() => move(id, 1)} aria-label={`Move ${label} down`}>
                        <Icons.chevronDown />
                      </Button>
                    </>
                  )}
                  <Switch checked={on} aria-label={`Show ${label}`} onCheckedChange={(checked) => toggle(id, checked)} />
                  {on && contactField(id)}
                  {on && look && (
                    <div className='flex w-full flex-wrap gap-1.5 pl-7' role='group' aria-label={`Icon for ${label}`}>
                      {[
                        ...(id === 'review' ? [{ id: 'google' as const, label: 'Google' }] : []),
                        ...looks,
                        ...(page.custom_icons?.[id] ? [{ id: 'custom' as const, label: 'Yours' }] : [])
                      ].map((choice) => (
                        <button
                          key={choice.id}
                          type='button'
                          aria-pressed={(page.icons?.[id] ?? 'soft') === choice.id}
                          onClick={() => setIcon(id, choice.id)}
                          className='aria-pressed:bg-muted flex items-center gap-1.5 rounded-lg border py-1 pr-2.5 pl-1 text-xs aria-pressed:border-cyan-500'
                        >
                          <ButtonIcon kind={id} look={choice.id} src={page.custom_icons?.[id]} className='size-7' />
                          {choice.label}
                        </button>
                      ))}
                      <label className='focus-within:ring-ring flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed px-2.5 py-1 text-xs focus-within:ring-2'>
                        <Icons.upload className='size-4' />
                        {page.custom_icons?.[id] ? 'Replace yours' : 'Upload yours'}
                        <input
                          type='file'
                          accept='image/svg+xml,image/png,image/jpeg,image/webp'
                          aria-label={`Upload an icon for ${label}`}
                          className='sr-only'
                          onChange={(e) => {
                            void uploadIcon(id, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
            <p className='text-muted-foreground text-xs'>
              {noContact && 'Update the café’s POS to add Location and WhatsApp buttons. '}
              Call waiter and Request bill show only on table codes. Switching either one on here also switches it on
              under Ordering.
            </p>
          </fieldset>
        </SectionCard>

        <SectionCard icon='badgeCheck' tone='cyan' title='FSSAI licence' description='14 digits, shown at the bottom of the page.'>
          <fieldset disabled={!canEdit} className='max-w-sm'>
            <Input value={page.fssai} inputMode='numeric' maxLength={14} aria-label='FSSAI licence number' onChange={(e) => set('fssai', e.target.value)} />
          </fieldset>
        </SectionCard>
        {saveButton}
      </>
    );
  }

  if (part === 'social') {
    return framed(
      <>
        {pageOff}
        <SectionCard
          icon='star'
          tone='emerald'
          title='Google reviews'
          highlight={!!page.review_url}
          description={`Guests get a "Review us on Google" button. Every guest sees it: Google doesn't allow asking only happy guests.${ownerOnly}`}
        >
          <fieldset disabled={!canEdit}>
            <Field
              label='Google review link'
              hint='In your Google Business Profile, open "Ask for reviews" and copy the link. It must start with https://.'
            >
              <Input value={page.review_url} placeholder='https://g.page/r/…/review' onChange={(e) => set('review_url', e.target.value)} />
            </Field>
          </fieldset>
        </SectionCard>
        <SectionCard icon='share' tone='emerald' title='Social links' description='Shown as icons at the bottom of the table page.'>
          <fieldset disabled={!canEdit} className='grid gap-4 md:grid-cols-2'>
            {(['instagram', 'facebook', 'youtube', 'maps'] as const).map((network) => (
              <Field key={network} label={network === 'maps' ? 'Google Maps' : network[0].toUpperCase() + network.slice(1)}>
                <Input
                  value={page.social[network]}
                  placeholder='https://'
                  onChange={(e) => set('social', { ...page.social, [network]: e.target.value })}
                />
              </Field>
            ))}
          </fieldset>
        </SectionCard>
        {saveButton}
      </>
    );
  }

  if (part === 'wifi') {
    if (!page.wifi.ssid && !stored?.wifi?.ssid && !adding) {
      return framed(
        <>
          {pageOff}
          <SectionEmpty
            icon='wifi'
            tone='violet'
            title='No Wi-Fi yet'
            text='Add your network once and every guest who scans a table code can join it in one tap. No more reading passwords out across the room.'
            action={
              canEdit && (
                <Button onClick={() => setAdding(true)}>
                  <Icons.add /> Add your Wi-Fi
                </Button>
              )
            }
          />
        </>
      );
    }
    return framed(
      <>
        {pageOff}
        <SectionCard
          icon='wifi'
          tone='violet'
          title='Your network'
          highlight
          description={`Anyone with a table code can see the password.${ownerOnly}`}
        >
          <fieldset disabled={!canEdit} className='grid gap-4 md:grid-cols-3'>
            <Field label='Wi-Fi name'>
              <Input value={page.wifi.ssid} maxLength={32} onChange={(e) => set('wifi', { ...page.wifi, ssid: e.target.value })} />
            </Field>
            <Field label='Password'>
              <Input
                value={page.wifi.password}
                maxLength={63}
                disabled={page.wifi.security === 'nopass'}
                onChange={(e) => set('wifi', { ...page.wifi, password: e.target.value })}
              />
            </Field>
            <Field label='Security'>
              <NativeSelect
                value={page.wifi.security}
                onChange={(e) => set('wifi', { ...page.wifi, security: e.target.value as TablePage['wifi']['security'] })}
              >
                <NativeSelectOption value='WPA'>WPA / WPA2</NativeSelectOption>
                <NativeSelectOption value='WEP'>WEP</NativeSelectOption>
                <NativeSelectOption value='nopass'>No password</NativeSelectOption>
              </NativeSelect>
            </Field>
          </fieldset>
        </SectionCard>
        {saveButton}
      </>
    );
  }

  if (page.links.length === 0 && !stored?.links?.length) {
    return framed(
      <>
        {pageOff}
        <SectionEmpty
          icon='link'
          tone='sky'
          title='No links yet'
          text='Add up to six buttons that take guests where you want: book a table, order a cake, follow you.'
          action={
            canEdit && (
              <Button onClick={() => set('links', [{ label: '', url: '' }])}>
                <Icons.add /> Add a link
              </Button>
            )
          }
        />
      </>
    );
  }
  return framed(
    <>
      {pageOff}
      <SectionCard
        icon='link'
        tone='sky'
        title='Your links'
        highlight
        description={`Up to six, in the order guests see them.${ownerOnly}`}
      >
        <fieldset disabled={!canEdit} className='space-y-2'>
          {page.links.map((link, index) => (
            <div key={index} className='flex gap-2'>
              <Input
                value={link.label}
                placeholder='Book a table'
                maxLength={40}
                aria-label={`Link ${index + 1} name`}
                onChange={(e) =>
                  set('links', page.links.map((l, i) => (i === index ? { ...l, label: e.target.value } : l)))
                }
              />
              <Input
                value={link.url}
                placeholder='https://'
                aria-label={`Link ${index + 1} address`}
                onChange={(e) =>
                  set('links', page.links.map((l, i) => (i === index ? { ...l, url: e.target.value } : l)))
                }
              />
              <Button type='button' variant='ghost' onClick={() => set('links', page.links.filter((_, i) => i !== index))}>
                Remove
              </Button>
            </div>
          ))}
          {page.links.length < 6 && (
            <Button type='button' variant='outline' size='sm' onClick={() => set('links', [...page.links, { label: '', url: '' }])}>
              <Icons.add /> Add a link
            </Button>
          )}
        </fieldset>
      </SectionCard>
      {saveButton}
    </>
  );
}
