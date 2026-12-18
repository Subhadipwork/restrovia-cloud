'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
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
import { useStored } from './card-style';

/** The POS's table page settings (shared/restrovia-table-page.ts in restrovia-pos). */
export type TablePage = {
  enabled: boolean;
  title: string;
  tagline: string;
  colour: string;
  tint: 'auto' | 'light' | 'dark';
  style: 'default' | 'classic' | 'editorial' | 'modern';
  /** The guest menu's look; missing from a POS that predates menu designs. */
  menu_layout?: 'list' | 'grid' | 'photo' | 'compact';
  menu_theme?: 'auto' | 'light' | 'dark' | 'cream';
  /** Quick games for guests while they wait (the Games add-on); on until the owner turns them off. */
  games?: boolean;
  /** The games the owner switched off, by the POS's game ids; missing from a POS before game choice. */
  hidden_games?: string[];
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

export const EMPTY: TablePage = {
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
export function Choices<T extends string>({
  label,
  value,
  options,
  onChange,
  columns,
  disabled = false
}: {
  label: string;
  value: T;
  options: { id: T; body: React.ReactNode }[];
  onChange: (value: T) => void;
  columns: string;
  disabled?: boolean;
}) {
  return (
    <div role='radiogroup' aria-label={label} className={cn('grid gap-2', columns)}>
      {options.map((option) => (
        <button
          key={option.id}
          type='button'
          role='radio'
          aria-checked={value === option.id}
          disabled={disabled}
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

/** One-click designs: colour, button tint, lettering and icon style that go well together. */
type Theme = {
  id: string;
  name: string;
  mood: 'light' | 'dark' | 'bright';
  colour: string;
  tint: TablePage['tint'];
  style: TablePage['style'];
  icons: Exclude<IconStyle, 'google' | 'custom'>;
};

const THEMES: Theme[] = [
  { id: 'coffee', name: 'Coffee house', mood: 'dark', colour: '#826A35', tint: 'auto', style: 'classic', icons: 'soft' },
  { id: 'fine', name: 'Fine dining', mood: 'dark', colour: '#1C1917', tint: 'dark', style: 'editorial', icons: 'plain' },
  { id: 'garden', name: 'Garden', mood: 'dark', colour: '#14532D', tint: 'light', style: 'modern', icons: 'solid' },
  { id: 'harbour', name: 'Harbour', mood: 'dark', colour: '#1E3A5F', tint: 'auto', style: 'default', icons: 'soft' },
  { id: 'midnight', name: 'Midnight', mood: 'dark', colour: '#0B1020', tint: 'dark', style: 'modern', icons: 'solid' },
  { id: 'espresso', name: 'Espresso', mood: 'dark', colour: '#3B2418', tint: 'dark', style: 'classic', icons: 'plain' },
  { id: 'forest', name: 'Deep forest', mood: 'dark', colour: '#243B2F', tint: 'auto', style: 'editorial', icons: 'emoji' },
  { id: 'bakery', name: 'Bakery', mood: 'light', colour: '#F4EFE6', tint: 'light', style: 'classic', icons: 'soft' },
  { id: 'clean', name: 'Clean white', mood: 'light', colour: '#FFFFFF', tint: 'light', style: 'default', icons: 'plain' },
  { id: 'mint', name: 'Mint', mood: 'light', colour: '#E6F4EE', tint: 'light', style: 'modern', icons: 'solid' },
  { id: 'blush', name: 'Blush', mood: 'light', colour: '#FDE2E7', tint: 'light', style: 'editorial', icons: 'emoji' },
  { id: 'sky', name: 'Sky', mood: 'light', colour: '#E0F2FE', tint: 'light', style: 'default', icons: 'soft' },
  { id: 'paper', name: 'Paper', mood: 'light', colour: '#FAF7F2', tint: 'dark', style: 'editorial', icons: 'plain' },
  { id: 'chilli', name: 'Chilli', mood: 'bright', colour: '#9F1239', tint: 'light', style: 'modern', icons: 'solid' },
  { id: 'terracotta', name: 'Terracotta', mood: 'bright', colour: '#7C2D12', tint: 'auto', style: 'editorial', icons: 'soft' },
  { id: 'mango', name: 'Mango', mood: 'bright', colour: '#F59E0B', tint: 'light', style: 'modern', icons: 'emoji' },
  { id: 'berry', name: 'Berry', mood: 'bright', colour: '#6D28D9', tint: 'light', style: 'default', icons: 'solid' },
  { id: 'lagoon', name: 'Lagoon', mood: 'bright', colour: '#0F766E', tint: 'auto', style: 'modern', icons: 'soft' }
];

const MOODS = { all: 'All', light: 'Light', dark: 'Dark', bright: 'Colourful', mine: 'My themes' } as const;
type Mood = keyof typeof MOODS;

const ICON_LOOKS: Theme['icons'][] = ['soft', 'solid', 'plain', 'emoji'];

/** The icon each button gets under a theme; your own uploaded icons stay. */
function themeIcons(look: Theme['icons'], current: TablePage['icons']): TablePage['icons'] {
  return Object.fromEntries(
    BUTTONS.map((b) => [
      b.id,
      current?.[b.id] === 'custom'
        ? 'custom'
        : b.id === 'review' && look === 'solid'
          ? 'google'
          : CONTACT.includes(b.id) && look === 'plain'
            ? 'soft'
            : look
    ])
  );
}

const applyTheme = (p: TablePage, t: Theme): TablePage => ({
  ...p,
  colour: t.colour,
  tint: t.tint,
  style: t.style,
  icons: themeIcons(t.icons, p.icons)
});

/** The look the page has now, as a theme an owner can keep. */
function currentLook(p: TablePage): Theme['icons'] {
  const used = BUTTONS.map((b) => p.icons?.[b.id] ?? 'soft').find((l) => l !== 'google' && l !== 'custom');
  return ICON_LOOKS.includes(used as Theme['icons']) ? (used as Theme['icons']) : 'soft';
}

function cleanThemes(raw: string | null): Theme[] {
  try {
    const list = JSON.parse(raw ?? '[]') as Partial<Theme>[];
    return (Array.isArray(list) ? list : [])
      .filter(
        (t): t is Theme =>
          typeof t.id === 'string' &&
          typeof t.name === 'string' &&
          /^#[0-9a-f]{6}$/i.test(t.colour ?? '') &&
          ['auto', 'light', 'dark'].includes(t.tint ?? '') &&
          ['default', 'classic', 'editorial', 'modern'].includes(t.style ?? '') &&
          ICON_LOOKS.includes(t.icons as Theme['icons'])
      )
      .slice(0, 8);
  } catch {
    return [];
  }
}

const TAGLINES = [
  'Simply good coffee',
  'Fresh from our kitchen',
  'Made with love, served with a smile',
  'Scan, order, relax',
  'घर जैसा खाना'
];

const TITLE_FONT: Record<TablePage['style'], React.CSSProperties> = {
  default: { fontWeight: 600 },
  classic: { fontFamily: 'Georgia, serif', fontVariant: 'small-caps', letterSpacing: '0.03em' },
  editorial: { fontFamily: 'Georgia, serif', fontWeight: 500 },
  modern: { textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 800 }
};

const hex = (n: number) => n.toString(16).padStart(2, '0');

function luminance(colour: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(colour.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** How well the page's own text reads on the colour: the preview uses white on dark, ink on light. */
function readability(colour: string) {
  const bg = luminance(colour);
  const fg = isDark(colour) ? 1 : luminance('#1c1917');
  const ratio = (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
  return ratio >= 7 ? 'great' : ratio >= 4.5 ? 'good' : 'hard';
}

/** A random colour that still reads well, for "Surprise me". */
function surprise(): Theme {
  const styles: TablePage['style'][] = ['default', 'classic', 'editorial', 'modern'];
  for (;;) {
    const h = Math.random() * 360;
    const dark = Math.random() < 0.6;
    const [s, l] = dark ? [0.45 + Math.random() * 0.4, 0.16 + Math.random() * 0.14] : [0.25 + Math.random() * 0.5, 0.86 + Math.random() * 0.1];
    const f = (n: number) => {
      const k = (n + h / 30) % 12;
      return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    const colour = `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`.toUpperCase();
    if (readability(colour) !== 'hard') {
      const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];
      return { id: 'surprise', name: 'Surprise', mood: 'bright', colour, tint: 'auto', style: pick(styles), icons: pick(ICON_LOOKS) };
    }
  }
}

/** The main colours in the logo, most used first, skipping near-white, near-black and see-through. */
async function logoColours(src: string): Promise<string[]> {
  const picture = new Image();
  picture.src = src;
  await picture.decode();
  const side = 48;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.drawImage(picture, 0, 0, side, side);
  const data = ctx.getImageData(0, 0, side, side).data;
  const counts = new Map<string, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    if (a < 200) continue;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max > 240 && min > 225) continue;
    if (max < 22) continue;
    const key = `${r >> 5}-${g >> 5}-${b >> 5}`;
    const bucket = counts.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    counts.set(key, { n: bucket.n + 1, r: bucket.r + r, g: bucket.g + g, b: bucket.b + b });
  }
  return [...counts.values()]
    .toSorted((a, b) => b.n - a.n)
    .slice(0, 5)
    .map((c) => `#${hex(Math.round(c.r / c.n))}${hex(Math.round(c.g / c.n))}${hex(Math.round(c.b / c.n))}`.toUpperCase());
}

/** A small phone-like tile showing a theme's colour, tint, lettering and icons. */
function ThemeTile({ theme, storeName }: { theme: Theme; storeName: string }) {
  const dark = isDark(theme.colour);
  const darkCards = theme.tint === 'dark' || (theme.tint === 'auto' && dark);
  const kinds = ['order', 'call_waiter', 'review'];
  return (
    <span
      aria-hidden
      className='flex h-32 flex-col items-center gap-1.5 overflow-hidden rounded-lg border px-2 pt-3'
      style={{ background: theme.colour, color: dark ? '#fff' : '#1c1917' }}
    >
      <span className='size-5 rounded-full border border-white/60 bg-white/80' />
      <span className='max-w-full truncate text-[10px]' style={TITLE_FONT[theme.style]}>
        {storeName || 'Your café'}
      </span>
      {kinds.map((kind) => (
        <span
          key={kind}
          className='flex h-[18px] w-full items-center gap-1 rounded px-1 text-[7px] shadow-xs'
          style={{ background: darkCards ? '#262626' : '#ffffff' }}
        >
          <ButtonIcon kind={kind} look={kind === 'review' && theme.icons === 'solid' ? 'google' : theme.icons} className='size-3' />
          <span className='h-1 w-8 rounded-full' style={{ background: darkCards ? '#ffffff88' : '#1c191755' }} />
        </span>
      ))}
    </span>
  );
}

/** A ring that fills as the page gets set up. */
function Ring({ value }: { value: number }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox='0 0 52 52' className='size-14 shrink-0 -rotate-90' aria-hidden>
      <circle cx='26' cy='26' r={r} fill='none' strokeWidth='5' className='stroke-muted' />
      <circle
        cx='26'
        cy='26'
        r={r}
        fill='none'
        strokeWidth='5'
        strokeLinecap='round'
        strokeDasharray={c}
        strokeDashoffset={c * (1 - value)}
        className='stroke-cyan-500 transition-[stroke-dashoffset] duration-500 ease-out'
      />
    </svg>
  );
}

const SECTIONS = [
  ['page-themes', 'Themes'],
  ['page-brand', 'Name & colour'],
  ['page-images', 'Images'],
  ['page-look', 'Look'],
  ['page-buttons', 'Buttons'],
  ['page-licence', 'Licence']
] as const;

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
  const [baseline, setBaseline] = useState(() => JSON.stringify({ page, assistOn }));
  const dirty = JSON.stringify({ page, assistOn }) !== baseline;
  const discard = () => {
    const saved = JSON.parse(baseline) as { page: TablePage; assistOn: Assist };
    setPage(saved.page);
    setAssistOn(saved.assistOn);
  };
  const [previewOpen, setPreviewOpen] = useState(false);
  const [mood, setMood] = useState<Mood>('all');
  const [naming, setNaming] = useState(false);
  const [themeName, setThemeName] = useState('');
  const [myThemesRaw, saveMyThemes] = useStored('restrovia.table-page.my-themes');
  const myThemes = cleanThemes(myThemesRaw);
  const [logoPalette, setLogoPalette] = useState<string[]>([]);
  const pathname = usePathname();
  const sibling = (name: string) => pathname.replace(/\/[^/]+$/, `/${name}`);
  useEffect(() => {
    let live = true;
    if (page.logo) void logoColours(page.logo).then((list) => live && setLogoPalette(list), () => live && setLogoPalette([]));
    return () => {
      live = false;
    };
  }, [page.logo]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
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
    setBaseline(JSON.stringify({ page, assistOn }));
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

  const preview = <TablePagePreview page={page} storeName={storeName} assist={assistOn} />;
  const framed = (content: React.ReactNode) => (
    <div className='grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]'>
      <div className='min-w-0 space-y-4 pb-20'>{content}</div>
      {canEdit && dirty && (
        <div
          role='status'
          className='bg-background/95 supports-backdrop-filter:bg-background/80 fixed inset-x-0 bottom-4 z-40 mx-auto flex w-[calc(100%-2rem)] max-w-xl items-center gap-2 rounded-2xl border p-2 pl-4 shadow-xl backdrop-blur'
        >
          <span className='size-2 animate-pulse rounded-full bg-amber-500' aria-hidden />
          <span className='text-sm font-medium'>Unsaved changes</span>
          <div className='ml-auto flex gap-2'>
            <Button size='sm' variant='ghost' className='lg:hidden' onClick={() => setPreviewOpen(true)}>
              Preview
            </Button>
            <Button size='sm' variant='outline' disabled={saving} onClick={discard}>
              Discard
            </Button>
            <Button size='sm' disabled={saving} onClick={save}>
              {saving ? 'Saving…' : SAVED[part]}
            </Button>
          </div>
        </div>
      )}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className='max-h-[94vh] overflow-y-auto sm:max-w-xs'>
          <DialogHeader>
            <DialogTitle>Preview</DialogTitle>
          </DialogHeader>
          {preview}
        </DialogContent>
      </Dialog>
      <aside className='hidden space-y-4 lg:sticky lg:top-4 lg:block'>
        <TryLive url={liveUrl} />
        <div>
          <p className='mb-3 text-[11px] font-semibold tracking-[0.1em] text-cyan-600 uppercase dark:text-cyan-400'>
            Preview
          </p>
          {preview}
          <p className='text-muted-foreground mt-3 text-xs'>
            Changes show here as you make them. Save to send them to your tables.
          </p>
        </div>
      </aside>
    </div>
  );
  const pageColour = /^#[0-9a-f]{6}$/i.test(page.colour) ? page.colour : '';

  if (part === 'design') {
    const ready = [
      { label: 'Page switched on', done: page.enabled, href: '#page-top' },
      { label: 'Logo', done: !!page.logo, href: '#page-images' },
      { label: 'Cover photo', done: !!page.cover, href: '#page-images' },
      { label: 'Tagline', done: !!page.tagline.trim(), href: '#page-brand' },
      { label: 'Brand colour', done: !!pageColour, href: '#page-brand' },
      { label: 'Google review link', done: https(page.review_url), href: sibling('social') },
      { label: 'Wi-Fi', done: !!page.wifi.ssid, href: sibling('wifi') },
      { label: 'FSSAI licence', done: /^\d{14}$/.test(page.fssai), href: '#page-licence' }
    ];
    const score = ready.filter((r) => r.done).length / ready.length;
    const read = pageColour ? readability(pageColour) : null;
    const themeOn = (t: Theme) =>
      pageColour.toLowerCase() === t.colour.toLowerCase() &&
      page.tint === t.tint &&
      page.style === t.style &&
      BUTTONS.every((b) => (page.icons?.[b.id] ?? 'soft') === themeIcons(t.icons, page.icons)?.[b.id]);
    const shownThemes = mood === 'mine' ? myThemes : mood === 'all' ? THEMES : THEMES.filter((t) => t.mood === mood);
    const keepTheme = () => {
      const name = themeName.trim() || `My theme ${myThemes.length + 1}`;
      const theme: Theme = {
        id: `mine-${Date.now()}`,
        name,
        mood: isDark(pageColour || '#fafafa') ? 'dark' : 'light',
        colour: pageColour || '#FAFAFA',
        tint: page.tint,
        style: page.style,
        icons: currentLook(page)
      };
      if (saveMyThemes([theme, ...myThemes].slice(0, 8))) {
        toast.success(`Saved "${name}" to My themes`);
        setThemeName('');
        setNaming(false);
        setMood('mine');
      } else {
        toast.error('This browser could not save the theme.');
      }
    };
    const swatch = (colour: string, label?: string) => (
      <button
        key={colour}
        type='button'
        aria-label={label ?? `Use ${colour}`}
        aria-pressed={pageColour.toLowerCase() === colour.toLowerCase()}
        onClick={() => set('colour', colour)}
        className={cn(
          'size-8 rounded-full border shadow-xs transition-transform duration-150 ease-out hover:scale-110',
          pageColour.toLowerCase() === colour.toLowerCase() && 'ring-2 ring-cyan-500 ring-offset-2 ring-offset-background'
        )}
        style={{ background: colour }}
      />
    );
    return framed(
      <>
        <section id='page-top' className='bg-card scroll-mt-28 space-y-4 rounded-2xl border p-5'>
          <div className='flex flex-wrap items-center gap-4'>
            <div className='relative'>
              <Ring value={score} />
              <span className='absolute inset-0 flex items-center justify-center text-xs font-semibold tabular-nums'>
                {Math.round(score * 100)}%
              </span>
            </div>
            <div className='min-w-0 flex-1'>
              <p className='font-semibold'>
                {score === 1 ? 'Your table page is all set' : score >= 0.6 ? 'Almost there' : 'Let’s make it yours'}
              </p>
              <p className='text-muted-foreground text-sm'>
                {page.enabled ? 'On: guests see this page first when they scan.' : 'Off: guests go straight to the menu.'}
                {ownerOnly}
              </p>
            </div>
            <div className='flex items-center gap-2 text-sm'>
              <Switch
                checked={page.enabled}
                disabled={!canEdit}
                onCheckedChange={(on) => set('enabled', on)}
                aria-label='Show the table page'
              />
              {page.enabled ? 'On' : 'Off'}
            </div>
          </div>
          <div className='flex flex-wrap gap-1.5'>
            {ready.map((item) => (
              <a
                key={item.label}
                href={item.href}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors',
                  item.done
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'text-muted-foreground hover:border-cyan-500/50 hover:text-foreground'
                )}
              >
                {item.done ? <Icons.check className='size-3' /> : <Icons.add className='size-3' />}
                {item.label}
              </a>
            ))}
          </div>
        </section>

        <nav aria-label='Sections' className='bg-background/90 sticky top-16 z-10 -mx-1 flex gap-1 overflow-x-auto px-1 py-2 backdrop-blur md:top-14'>
          {SECTIONS.map(([id, label]) => (
            <a
              key={id}
              href={`#${id}`}
              className='hover:bg-muted text-muted-foreground hover:text-foreground shrink-0 rounded-full border px-3 py-1 text-xs font-medium'
            >
              {label}
            </a>
          ))}
          <Button type='button' size='sm' variant='outline' className='ml-auto h-7 shrink-0 rounded-full lg:hidden' onClick={() => setPreviewOpen(true)}>
            <Icons.phone /> Preview
          </Button>
        </nav>

        <SectionCard
          id='page-themes'
          icon='sparkles'
          tone='cyan'
          title='Themes'
          description='One tap sets the whole design: colour, button tint, lettering and icons. Fine-tune anything below, then keep it as your own theme.'
          action={
            <Button type='button' size='sm' variant='outline' disabled={!canEdit} onClick={() => setPage((p) => applyTheme(p, surprise()))}>
              <Icons.sparkles /> Surprise me
            </Button>
          }
        >
          <fieldset disabled={!canEdit} className='space-y-3'>
            <div className='flex flex-wrap items-center gap-1.5' role='group' aria-label='Theme kind'>
              {(Object.keys(MOODS) as Mood[])
                .filter((m) => m !== 'mine' || myThemes.length > 0)
                .map((m) => (
                  <button
                    key={m}
                    type='button'
                    aria-pressed={mood === m}
                    onClick={() => setMood(m)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs transition-colors hover:border-cyan-500/50',
                      mood === m && 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                    )}
                  >
                    {MOODS[m]}
                    {m === 'mine' && ` (${myThemes.length})`}
                  </button>
                ))}
              <div className='ml-auto flex items-center gap-1.5'>
                {naming ? (
                  <>
                    <Input
                      autoFocus
                      value={themeName}
                      maxLength={24}
                      placeholder='Name your theme'
                      aria-label='Theme name'
                      className='h-8 w-40'
                      onChange={(e) => setThemeName(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && keepTheme()}
                    />
                    <Button type='button' size='sm' onClick={keepTheme}>
                      Save
                    </Button>
                    <Button type='button' size='sm' variant='ghost' onClick={() => setNaming(false)}>
                      Cancel
                    </Button>
                  </>
                ) : (
                  <Button type='button' size='sm' variant='ghost' onClick={() => setNaming(true)}>
                    <Icons.add /> Save current as my theme
                  </Button>
                )}
              </div>
            </div>
            <div className='grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4'>
              {shownThemes.map((theme) => (
                <div key={theme.id} className='relative'>
                  <button
                    type='button'
                    aria-pressed={themeOn(theme)}
                    onClick={() => setPage((p) => applyTheme(p, theme))}
                    className={cn(
                      'group w-full rounded-xl border p-2 text-left transition-all duration-150 ease-out hover:-translate-y-0.5 hover:shadow-md',
                      themeOn(theme) && 'border-cyan-500 ring-2 ring-cyan-500/20'
                    )}
                  >
                    <ThemeTile theme={theme} storeName={page.title || storeName} />
                    <span className='mt-1.5 flex items-center justify-between gap-1 text-xs font-medium'>
                      <span className='truncate'>{theme.name}</span>
                      {themeOn(theme) && <Icons.check className='size-3.5 shrink-0 text-cyan-600' />}
                    </span>
                  </button>
                  {theme.id.startsWith('mine-') && (
                    <button
                      type='button'
                      aria-label={`Delete ${theme.name}`}
                      onClick={() => saveMyThemes(myThemes.filter((t) => t.id !== theme.id))}
                      className='bg-background hover:text-destructive absolute -top-2 -right-2 flex size-6 items-center justify-center rounded-full border shadow-sm'
                    >
                      <Icons.close className='size-3.5' />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {mood === 'mine' && myThemes.length === 0 && (
              <p className='text-muted-foreground text-sm'>No saved themes yet.</p>
            )}
            <p className='text-muted-foreground text-xs'>My themes are kept in this browser.</p>
          </fieldset>
        </SectionCard>

        <SectionCard id='page-brand' icon='text' tone='cyan' title='Name & colour'>
          <fieldset disabled={!canEdit} className='grid gap-5'>
            <Field
              label='Title'
              hint={`Shown at the top instead of your café name. Leave it empty to show "${storeName || 'your café name'}".`}
            >
              <div className='relative'>
                <Input value={page.title} maxLength={60} placeholder={storeName} className='pr-14' onChange={(e) => set('title', e.target.value)} />
                <span className='text-muted-foreground pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs tabular-nums'>
                  {page.title.length}/60
                </span>
              </div>
            </Field>
            <Field label='Tagline' hint='Optional. Shown under the title. Tap an idea to use it.'>
              <div className='relative'>
                <Input value={page.tagline} maxLength={120} placeholder='Simply good coffee' className='pr-16' onChange={(e) => set('tagline', e.target.value)} />
                <span className='text-muted-foreground pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs tabular-nums'>
                  {page.tagline.length}/120
                </span>
              </div>
              <div className='flex flex-wrap gap-1.5 pt-1'>
                {TAGLINES.map((line) => (
                  <button
                    key={line}
                    type='button'
                    onClick={() => set('tagline', line)}
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 text-xs transition-colors hover:border-cyan-500/50',
                      page.tagline === line && 'border-cyan-500 bg-cyan-500/10'
                    )}
                  >
                    {line}
                  </button>
                ))}
              </div>
            </Field>
            <div className='space-y-3'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <Label>Brand colour</Label>
                {read && (
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-xs font-medium',
                      read === 'great' && 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
                      read === 'good' && 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
                      read === 'hard' && 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                    )}
                  >
                    {read === 'great' ? 'Very easy to read' : read === 'good' ? 'Easy to read' : 'Hard to read: try a lighter or darker shade'}
                  </span>
                )}
              </div>
              <div className='flex flex-wrap items-center gap-2'>{SWATCHES.map((c) => swatch(c))}</div>
              {logoPalette.length > 0 && (
                <div className='flex flex-wrap items-center gap-2'>
                  <span className='text-muted-foreground flex items-center gap-1 text-xs'>
                    <Icons.sparkles className='size-3.5 text-cyan-600' /> From your logo
                  </span>
                  {logoPalette.map((c) => swatch(c, `Use ${c} from your logo`))}
                </div>
              )}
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
            </div>
          </fieldset>
        </SectionCard>

        <SectionCard id='page-images' icon='media' tone='cyan' title='Images' description='A cover photo across the top and your logo in a circle under it.'>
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
              hint='PNG, JPEG or WebP up to 15 MB. Square works best. We suggest page colours from it.'
              src={page.logo}
              round
              onPick={(file) => void image('logo', file, LOGO)}
              onRemove={() => set('logo', '')}
            />
          </fieldset>
        </SectionCard>

        <SectionCard id='page-look' icon='adjustments' tone='cyan' title='Look' description='Button tint and the lettering for your title and buttons.'>
          <fieldset disabled={!canEdit} className='space-y-5'>
            <div className='space-y-2'>
              <Label>Button tint</Label>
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
            </div>
            <div className='space-y-2'>
              <Label>Lettering</Label>
              <Choices
                label='Style'
                value={page.style}
                onChange={(style) => set('style', style)}
                columns='grid-cols-2 sm:grid-cols-4'
                options={STYLES.map((style) => ({
                  id: style.id,
                  body: (
                    <>
                      <span className={cn('block truncate text-lg', style.className)} style={TITLE_FONT[style.id]}>
                        {page.title || storeName || 'Your café'}
                      </span>
                      <span className='text-muted-foreground mt-0.5 block text-xs'>{style.label}</span>
                    </>
                  )
                }))}
              />
            </div>
          </fieldset>
        </SectionCard>

        <SectionCard
          id='page-buttons'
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

        <SectionCard id='page-licence' icon='badgeCheck' tone='cyan' title='FSSAI licence' description='14 digits, shown at the bottom of the page.'>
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
