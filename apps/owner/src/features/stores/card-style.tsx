'use client';

import { Children, cloneElement, useCallback, useMemo, useSyncExternalStore, type ReactElement } from 'react';

export type CardLayout = 'stack' | 'steps' | 'poster' | 'menu' | 'label' | 'arch' | 'wave' | 'ticket' | 'glow' | 'frame' | 'number' | 'badge';

export type CardFont = 'bold' | 'clean' | 'serif' | 'rounded' | 'mono';
export type CardPattern = 'none' | 'dots' | 'grid' | 'stripes' | 'checks';

export type CardStyle = {
  template: string;
  layout: CardLayout;
  bg: string;
  ink: string;
  accent: string;
  frame: 'none' | 'thin' | 'dashed' | 'solid';
  radius: number;
  band: boolean;
  panel: boolean;
  font: CardFont;
  pattern: CardPattern;
};

type Template = {
  id: string;
  name: string;
  hint: string;
  style: Omit<CardStyle, 'template' | 'font' | 'pattern'> & Partial<Pick<CardStyle, 'font' | 'pattern'>>;
};

export const LAYOUT_LABELS: Record<CardLayout, string> = {
  steps: 'Steps',
  poster: 'Poster',
  menu: 'Bold menu',
  label: 'Labels',
  arch: 'Arch',
  wave: 'Wave',
  ticket: 'Ticket',
  glow: 'Glow',
  frame: 'Scan-me frame',
  number: 'Big number',
  badge: 'Round stamp',
  stack: 'Simple'
};

export const FONT_LABELS: Record<CardFont, string> = {
  bold: 'Bold',
  clean: 'Clean',
  serif: 'Elegant serif',
  rounded: 'Friendly',
  mono: 'Typewriter'
};

export const PATTERN_LABELS: Record<CardPattern, string> = {
  none: 'None',
  dots: 'Dots',
  grid: 'Grid',
  stripes: 'Stripes',
  checks: 'Checks'
};

/** Colour sets for "Make your own": card, text and highlight. */
export const PALETTES: { name: string; bg: string; ink: string; accent: string }[] = [
  { name: 'Espresso', bg: '#3b2418', ink: '#fdf3e7', accent: '#e9a23b' },
  { name: 'Mint', bg: '#e6f4ee', ink: '#0f3d2e', accent: '#10b981' },
  { name: 'Berry', bg: '#4a1036', ink: '#ffffff', accent: '#f472b6' },
  { name: 'Navy', bg: '#0f1f3d', ink: '#ffffff', accent: '#38bdf8' },
  { name: 'Paper', bg: '#faf7f2', ink: '#1c1917', accent: '#b45309' },
  { name: 'Lime', bg: '#1a2e05', ink: '#f7fee7', accent: '#a3e635' },
  { name: 'Peach', bg: '#ffe4d6', ink: '#5b1d0b', accent: '#f97316' },
  { name: 'Charcoal', bg: '#18181b', ink: '#fafafa', accent: '#f43f5e' }
];

/** Cards recreated from popular restaurant QR table-tent designs. */
export const CARD_TEMPLATES: Template[] = [
  {
    id: 'forest',
    name: 'Forest',
    hint: 'Green card with 3 steps',
    style: { layout: 'steps', bg: '#1b5232', ink: '#ffffff', accent: '#f97316', frame: 'none', radius: 28, band: false, panel: true }
  },
  {
    id: 'garden',
    name: 'Garden poster',
    hint: 'Big headline, table label',
    style: { layout: 'poster', bg: '#12301f', ink: '#fdf6e3', accent: '#d9c27a', frame: 'none', radius: 8, band: false, panel: true }
  },
  {
    id: 'tomato',
    name: 'Tomato',
    hint: 'Bold red, knife and fork',
    style: { layout: 'menu', bg: '#c8452f', ink: '#ffffff', accent: '#f9d342', frame: 'none', radius: 8, band: false, panel: true }
  },
  {
    id: 'sunny',
    name: 'Sunny label',
    hint: 'Yellow with black labels',
    style: { layout: 'label', bg: '#f6c027', ink: '#111111', accent: '#111111', frame: 'none', radius: 10, band: false, panel: true }
  },
  {
    id: 'classic',
    name: 'Classic',
    hint: 'White, dashed cut line',
    style: { layout: 'stack', bg: '#ffffff', ink: '#111111', accent: '#111111', frame: 'dashed', radius: 16, band: false, panel: false }
  },
  {
    id: 'bold',
    name: 'Bold dark',
    hint: 'Dark, yellow call-out',
    style: { layout: 'stack', bg: '#111827', ink: '#ffffff', accent: '#facc15', frame: 'none', radius: 20, band: false, panel: true }
  },
  {
    id: 'warm',
    name: 'Warm café',
    hint: 'Cream, coloured border',
    style: { layout: 'stack', bg: '#fff7ed', ink: '#431407', accent: '#ea580c', frame: 'solid', radius: 24, band: false, panel: false }
  },
  {
    id: 'banner',
    name: 'Banner',
    hint: 'Coloured header band',
    style: { layout: 'stack', bg: '#ffffff', ink: '#111111', accent: '#2563eb', frame: 'thin', radius: 12, band: true, panel: false }
  },
  {
    id: 'arch',
    name: 'Elegant arch',
    hint: 'Cream and gold, serif',
    style: { layout: 'arch', bg: '#f7f1e5', ink: '#2b2418', accent: '#a8813a', frame: 'none', radius: 16, band: false, panel: true }
  },
  {
    id: 'wave',
    name: 'Wave',
    hint: 'Colour top, white below',
    style: { layout: 'wave', bg: '#ffffff', ink: '#1f2937', accent: '#0f766e', frame: 'none', radius: 20, band: false, panel: true }
  },
  {
    id: 'ticket',
    name: 'Ticket',
    hint: 'Tear-off table stub',
    style: { layout: 'ticket', bg: '#7c1d2b', ink: '#fff4e6', accent: '#f4b942', frame: 'none', radius: 18, band: false, panel: true }
  },
  {
    id: 'glow',
    name: 'Night glow',
    hint: 'Dark with a soft glow',
    style: { layout: 'glow', bg: '#0b1020', ink: '#ffffff', accent: '#22d3ee', frame: 'none', radius: 22, band: false, panel: true }
  },
  {
    id: 'chalk',
    name: 'Chalkboard',
    hint: 'Dark green, hand-drawn feel',
    style: { layout: 'steps', bg: '#243b2f', ink: '#f5f5f0', accent: '#fde68a', frame: 'none', radius: 14, band: false, panel: true, font: 'rounded', pattern: 'grid' }
  },
  {
    id: 'bakery',
    name: 'Bakery',
    hint: 'Pink, friendly and soft',
    style: { layout: 'arch', bg: '#fde2e7', ink: '#5b1a2c', accent: '#e11d74', frame: 'none', radius: 26, band: false, panel: true, font: 'rounded', pattern: 'dots' }
  },
  {
    id: 'bistro',
    name: 'Bistro',
    hint: 'Red checks, classic diner',
    style: { layout: 'ticket', bg: '#b91c1c', ink: '#ffffff', accent: '#fef3c7', frame: 'none', radius: 12, band: false, panel: true, font: 'serif', pattern: 'checks' }
  },
  {
    id: 'minimal',
    name: 'Minimal',
    hint: 'White, typewriter text',
    style: { layout: 'label', bg: '#ffffff', ink: '#111111', accent: '#111111', frame: 'thin', radius: 6, band: false, panel: false, font: 'mono', pattern: 'none' }
  },
  {
    id: 'coastal',
    name: 'Coastal',
    hint: 'Blue wave with stripes',
    style: { layout: 'wave', bg: '#f0f9ff', ink: '#0c4a6e', accent: '#0284c7', frame: 'none', radius: 20, band: false, panel: true, font: 'clean', pattern: 'stripes' }
  },
  {
    id: 'scanme',
    name: 'Scan me',
    hint: 'Code in a bold frame',
    style: { layout: 'frame', bg: '#fff7ed', ink: '#1c1917', accent: '#ea580c', frame: 'none', radius: 18, band: false, panel: true, font: 'bold', pattern: 'dots' }
  },
  {
    id: 'tableno',
    name: 'Big number',
    hint: 'Table number seen from afar',
    style: { layout: 'number', bg: '#111827', ink: '#ffffff', accent: '#facc15', frame: 'none', radius: 18, band: false, panel: true, font: 'clean' }
  },
  {
    id: 'stamp',
    name: 'Round stamp',
    hint: 'Café name around the code',
    style: { layout: 'badge', bg: '#f3efe6', ink: '#1f3b2d', accent: '#1f6f4a', frame: 'none', radius: 20, band: false, panel: true, font: 'serif' }
  }
];

export const CUSTOM_ID = 'custom';

export function templateStyle(id: string): CardStyle {
  const found = CARD_TEMPLATES.find((t) => t.id === id) ?? CARD_TEMPLATES[0];
  return { template: found.id, font: 'bold', pattern: 'none', ...found.style };
}

const HEX = /^#[0-9a-f]{6}$/i;
const FRAMES = ['none', 'thin', 'dashed', 'solid'] as const;
const LAYOUTS = ['stack', 'steps', 'poster', 'menu', 'label', 'arch', 'wave', 'ticket', 'glow', 'frame', 'number', 'badge'] as const;
const FONTS = Object.keys(FONT_LABELS) as CardFont[];
const PATTERNS = Object.keys(PATTERN_LABELS) as CardPattern[];

function clean(value: unknown): CardStyle {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<CardStyle>;
  if (!LAYOUTS.includes(v.layout as CardLayout)) return templateStyle('forest');
  const base = templateStyle(typeof v.template === 'string' ? v.template : 'classic');
  return {
    template:
      v.template === CUSTOM_ID || CARD_TEMPLATES.some((t) => t.id === v.template)
        ? (v.template as string)
        : base.template,
    layout: LAYOUTS.includes(v.layout as CardLayout) ? v.layout! : base.layout,
    bg: HEX.test(v.bg ?? '') ? v.bg! : base.bg,
    ink: HEX.test(v.ink ?? '') ? v.ink! : base.ink,
    accent: HEX.test(v.accent ?? '') ? v.accent! : base.accent,
    frame: FRAMES.includes(v.frame as (typeof FRAMES)[number]) ? v.frame! : base.frame,
    radius: typeof v.radius === 'number' ? Math.min(32, Math.max(0, v.radius)) : base.radius,
    band: typeof v.band === 'boolean' ? v.band : base.band,
    panel: typeof v.panel === 'boolean' ? v.panel : base.panel,
    font: FONTS.includes(v.font as CardFont) ? v.font! : base.font,
    pattern: PATTERNS.includes(v.pattern as CardPattern) ? v.pattern! : base.pattern
  };
}

export const STEPS = ['Scan the QR code', 'Open the table page', 'Order or call staff'];

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener('storage', fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', fn);
  };
};

export function useStored(key: string) {
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null
  );
  const save = useCallback(
    (value: unknown) => {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        return false;
      }
      listeners.forEach((fn) => fn());
      return true;
    },
    [key]
  );
  return [raw, save] as const;
}

/** The chosen card style, kept in this browser for this café. */
export function useCardStyle(storeId: string) {
  const [raw, save] = useStored(`restrovia.table-qr.card-style.${storeId}`);
  const style = useMemo(() => {
    try {
      return raw ? clean(JSON.parse(raw)) : templateStyle('forest');
    } catch {
      return templateStyle('forest');
    }
  }, [raw]);
  return [style, save as (next: CardStyle) => boolean] as const;
}

/** `src: null` means nothing chosen here, so the café's own logo is used; '' means no logo. */
export type CardLogo = { src: string | null; inQr: boolean };

const IMAGE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

/** Kept apart from the style, so picking another card keeps the logo. */
export function useCardLogo(storeId: string) {
  const [raw, save] = useStored(`restrovia.table-qr.card-logo.${storeId}`);
  const logo = useMemo<CardLogo>(() => {
    try {
      const v = (raw ? JSON.parse(raw) : {}) as Partial<CardLogo>;
      const src = v.src === '' || IMAGE.test(v.src ?? '') ? v.src! : null;
      return { src, inQr: v.inQr === true };
    } catch {
      return { src: null, inQr: false };
    }
  }, [raw]);
  return [logo, save as (next: CardLogo) => boolean] as const;
}

const FRAME_CSS: Record<CardStyle['frame'], (c: CardStyle) => string> = {
  none: () => 'none',
  thin: () => '1px solid #d4d4d4',
  dashed: () => '1px dashed #bbbbbb',
  solid: (c) => `3px solid ${c.accent}`
};

/** The owner's own wording. A missing field keeps the suggested text; '' leaves that line off. */
export type CardWords = { store?: string; header?: string; hint?: string; footer?: string; label?: string; steps?: string[] };

export const HEADLINES = ['Scan to order', 'Scan for our menu', 'Order from your table', 'Scan. Order. Enjoy.', 'स्कैन करें, ऑर्डर करें'];
export const HINT = 'Scan with your phone camera';
export const TABLE_LABEL = 'Table';

/** Layouts that print a "Table" word above the table's name. */
export const LABEL_LAYOUTS: CardLayout[] = ['poster', 'ticket', 'number'];

/** Which lines each layout draws, so the editor only offers text that shows. */
export const HINT_LAYOUTS: CardLayout[] = ['steps', 'poster', 'arch', 'wave', 'ticket', 'glow', 'frame', 'number', 'badge'];
export const FOOTER_LAYOUTS: CardLayout[] = ['menu', 'label', 'stack', 'wave', 'glow'];

export function useCardWords(storeId: string) {
  const [raw, save] = useStored(`restrovia.table-qr.card-words.${storeId}`);
  const words = useMemo<CardWords>(() => {
    try {
      const v = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
      const line = (x: unknown) => (typeof x === 'string' ? x.slice(0, 40) : undefined);
      return {
        store: line(v.store),
        header: line(v.header),
        hint: line(v.hint),
        footer: line(v.footer),
        label: line(v.label),
        steps: Array.isArray(v.steps) ? STEPS.map((step, i) => line(v.steps && (v.steps as unknown[])[i]) ?? step) : undefined
      };
    } catch {
      return {};
    }
  }, [raw]);
  return [words, save as (next: CardWords) => boolean] as const;
}

export type CardText = {
  hint: string;
  steps: string[];
  store: string;
  header: string;
  /** The table's name on its own, e.g. "T4" or "Counter". */
  table: string;
  footer: string;
  /** The word above the table's name, e.g. "Table". */
  label: string;
  qr: string | null;
  alt: string;
  logo: string;
  /** Draw the logo over the middle of the code; the code must then use error level H. */
  logoInQr: boolean;
};

const SANS = 'system-ui, sans-serif';
const SHADE =
  'radial-gradient(circle at 15% 0%, rgba(255,255,255,0.18), transparent 55%), radial-gradient(circle at 100% 100%, rgba(0,0,0,0.18), transparent 55%)';
/** Width ÷ height of the tall card layouts. */
const TALL = 0.6;

const FONT_FACES: Record<CardFont, { head: string; body: string; weight: number }> = {
  bold: { head: "'Arial Black','Helvetica Neue',Arial,sans-serif", body: SANS, weight: 900 },
  clean: { head: "'Helvetica Neue',Helvetica,Arial,sans-serif", body: SANS, weight: 800 },
  serif: { head: "Georgia,'Times New Roman',serif", body: "Georgia,'Times New Roman',serif", weight: 700 },
  rounded: { head: "'Trebuchet MS','Arial Rounded MT Bold',Verdana,sans-serif", body: "'Trebuchet MS',Verdana,sans-serif", weight: 800 },
  mono: { head: "ui-monospace,Menlo,Consolas,'Courier New',monospace", body: "ui-monospace,Menlo,Consolas,monospace", weight: 800 }
};

/** A faint repeat pattern in the text colour, drawn behind everything on the card. */
function patternLayer(style: CardStyle): React.CSSProperties | null {
  const ink = `${style.ink}1f`;
  switch (style.pattern) {
    case 'dots':
      return { backgroundImage: `radial-gradient(${ink} 0.09em, transparent 0.11em)`, backgroundSize: '0.9em 0.9em' };
    case 'grid':
      return {
        backgroundImage: `linear-gradient(${ink} 0.05em, transparent 0.05em), linear-gradient(90deg, ${ink} 0.05em, transparent 0.05em)`,
        backgroundSize: '1.2em 1.2em'
      };
    case 'stripes':
      return { backgroundImage: `repeating-linear-gradient(45deg, ${ink} 0 0.25em, transparent 0.25em 1em)` };
    case 'checks':
      return {
        backgroundImage: `conic-gradient(${ink} 25%, transparent 0 50%, ${ink} 0 75%, transparent 0)`,
        backgroundSize: '1.6em 1.6em'
      };
    default:
      return null;
  }
}

/** Shrinks a long headline so the card's fixed height still holds everything. */
const fit = (text: string, em: number) => `${em * Math.min(1, Math.max(0.55, Math.sqrt(17 / Math.max(1, text.length))))}em`;

/** First word and the rest, so a headline can be styled in two parts. */
function split(header: string): [string, string] {
  const words = header.trim().split(/\s+/);
  return [words[0] ?? '', words.slice(1).join(' ')];
}

/** Shrinks a table name so even "Counter" fits across the card at poster size. */
const bigFit = (text: string, em: number) => `${Math.min(em, 13.5 / Math.max(1, [...text].length * 0.62))}em`;

/** Black or white, whichever reads better on the colour. */
function textOn(colour: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6 ? '#111111' : '#ffffff';
}

/** Rough widths of capital letters, in em, so letters around a circle sit evenly. */
const glyphWidth = (c: string) => (/[\sIJ.,'·]/.test(c) ? 0.38 : /[MW]/.test(c) ? 0.95 : /[A-Z0-9ÀÁÂÄÉÈÊËÖÓÔÜÚ&]/.test(c) ? 0.7 : 0.62);

/**
 * Letters set one by one around a circle in a 100 × 100 box, without an SVG id, so many cards can
 * share a page. `bottom` reads left to right along the lower edge; `max` is the widest arc in degrees.
 */
function ArcText({ text, r, colour, font, weight, bottom = false, max }: { text: string; r: number; colour: string; font: string; weight: number; bottom?: boolean; max: number }) {
  const chars = [...text];
  if (!chars.length) return null;
  const track = 0.12;
  const units = chars.reduce((sum, c) => sum + glyphWidth(c) + track, 0);
  const size = Math.min(6.4, (r * ((max * Math.PI) / 180)) / units);
  const span = ((units * size) / r) * (180 / Math.PI);
  let along = 0;
  return (
    <>
      {chars.map((c, i) => {
        const w = glyphWidth(c) + track;
        const step = ((along + w / 2) * size * 180) / (r * Math.PI) - span / 2;
        along += w;
        const angle = bottom ? 180 - step : step;
        const rad = ((angle - 90) * Math.PI) / 180;
        const x = 50 + r * Math.cos(rad);
        const y = 50 + r * Math.sin(rad);
        return (
          <text
            // eslint-disable-next-line react/no-array-index-key
            key={i}
            x={x}
            y={y}
            transform={`rotate(${bottom ? angle + 180 : angle} ${x} ${y})`}
            textAnchor='middle'
            dominantBaseline='central'
            fill={colour}
            fontFamily={font}
            fontWeight={weight}
            fontSize={size}
          >
            {c}
          </text>
        );
      })}
    </>
  );
}

function QrImage({ text }: { text: CardText }) {
  if (!text.qr) return <div style={{ width: '100%', aspectRatio: '1' }} />;
  return (
    <div style={{ position: 'relative', width: '100%', lineHeight: 0 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={text.qr} alt={text.alt} style={{ width: '100%', display: 'block' }} />
      {text.logo && text.logoInQr && (
        <div
          style={{
            position: 'absolute',
            top: '39%',
            left: '39%',
            width: '22%',
            height: '22%',
            background: '#ffffff',
            borderRadius: '18%',
            padding: '1.2%',
            boxSizing: 'border-box'
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={text.logo} alt='' style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        </div>
      )}
    </div>
  );
}

function Qr({ text, style, size, ring }: { text: CardText; style: CardStyle; size: string; ring?: string }) {
  return (
    <div
      style={{
        background: '#ffffff',
        padding: style.panel ? '0.6em' : 0,
        borderRadius: '0.7em',
        width: size,
        boxSizing: 'border-box',
        border: ring
      }}
    >
      <QrImage text={text} />
    </div>
  );
}

/** The logo in a white tile, so any logo reads on any card colour. Nothing when there is no logo. */
function Logo({ text, size = 3, round = false, ring }: { text: CardText; size?: number; round?: boolean; ring?: string }) {
  if (!text.logo) return null;
  return (
    <div
      style={{
        width: `${size}em`,
        height: `${size}em`,
        flexShrink: 0,
        background: '#ffffff',
        borderRadius: round ? '50%' : '0.6em',
        border: ring,
        padding: round ? '0.4em' : '0.25em',
        boxSizing: 'border-box',
        overflow: 'hidden'
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={text.logo} alt='' style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
    </div>
  );
}

/** Logo beside the café's name, for cards where height is tight. */
function Brand({ text, style, logoSize = 2.8 }: { text: CardText; style?: React.CSSProperties; logoSize?: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.55em' }}>
      <Logo text={text} size={logoSize} />
      <span style={{ fontSize: '0.8em', fontWeight: 700, letterSpacing: '0.18em', textTransform: 'uppercase', ...style }}>
        {text.store}
      </span>
    </div>
  );
}

function Corners({ colour }: { colour: string }) {
  const arm = (pos: React.CSSProperties, sides: React.CSSProperties): React.CSSProperties => ({
    position: 'absolute',
    width: '1.3em',
    height: '1.3em',
    borderColor: colour,
    borderStyle: 'solid',
    borderWidth: 0,
    borderRadius: '0.5em',
    ...pos,
    ...sides
  });
  return (
    <>
      <span style={arm({ top: '-0.4em', left: '-0.4em' }, { borderTopWidth: '0.2em', borderLeftWidth: '0.2em' })} />
      <span style={arm({ top: '-0.4em', right: '-0.4em' }, { borderTopWidth: '0.2em', borderRightWidth: '0.2em' })} />
      <span style={arm({ bottom: '-0.4em', left: '-0.4em' }, { borderBottomWidth: '0.2em', borderLeftWidth: '0.2em' })} />
      <span style={arm({ bottom: '-0.4em', right: '-0.4em' }, { borderBottomWidth: '0.2em', borderRightWidth: '0.2em' })} />
    </>
  );
}

const Fork = ({ colour }: { colour: string }) => (
  <svg viewBox='0 0 20 100' style={{ width: '1.3em', height: '6em' }} fill={colour} aria-hidden>
    <rect x='1' y='0' width='3' height='34' rx='1.5' />
    <rect x='8.5' y='0' width='3' height='34' rx='1.5' />
    <rect x='16' y='0' width='3' height='34' rx='1.5' />
    <path d='M1 28h18v6c0 8-6 10-7.5 14L11 100H9l-.5-52C7 44 1 42 1 34z' />
  </svg>
);

const Knife = ({ colour }: { colour: string }) => (
  <svg viewBox='0 0 20 100' style={{ width: '1.3em', height: '6em' }} fill={colour} aria-hidden>
    <path d='M4 2c10 0 14 14 14 36 0 8-3 10-8 10v52H8V2z' />
  </svg>
);

const Phone = ({ colour }: { colour: string }) => (
  <svg viewBox='0 0 24 24' style={{ width: '1.4em', height: '1.4em' }} fill='none' stroke={colour} strokeWidth='2' aria-hidden>
    <rect x='6' y='2' width='12' height='20' rx='3' />
    <path d='M10 18h4' strokeLinecap='round' />
  </svg>
);

const Pin = ({ colour }: { colour: string }) => (
  <svg viewBox='0 0 24 24' style={{ width: '1.1em', height: '1.1em' }} fill={colour} aria-hidden>
    <path d='M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6a2.5 2.5 0 0 1 0 5.5z' />
  </svg>
);

/** A half-circle bite out of a ticket's tear line. */
const notch = (side: 'left' | 'right'): React.CSSProperties => ({
  position: 'absolute',
  top: '-0.8em',
  [side]: '-0.8em',
  width: '1.6em',
  height: '1.6em',
  borderRadius: '50%',
  background: '#ffffff'
});

/**
 * One card. Sizes are in em, so the caller sets the font size to scale it (preview or print):
 * a card is 16em wide. `aspect` (width ÷ height) stretches it to fill a paper size.
 */
export function CardView({
  style,
  text,
  aspect,
  bare = false
}: {
  style: CardStyle;
  text: CardText;
  aspect?: number;
  /** Leave off the soft shading, when an outer frame draws it across the whole page. */
  bare?: boolean;
}) {
  if (aspect && style.layout !== 'stack' && aspect > TALL + 0.02) {
    // Tall cards are drawn for TALL; on wider paper the card sits centred on its own colour.
    const f = TALL / aspect;
    const pattern = patternLayer(style);
    return (
      <div
        style={{
          width: '100%',
          aspectRatio: String(aspect),
          backgroundColor: style.bg,
          border: FRAME_CSS[style.frame](style),
          borderRadius: `${style.radius / 16}em`,
          overflow: 'hidden',
          display: 'flex',
          justifyContent: 'center',
          boxSizing: 'border-box',
          backgroundImage: [pattern?.backgroundImage, SHADE].filter(Boolean).join(', '),
          backgroundSize: pattern?.backgroundSize ? `${pattern.backgroundSize}, auto, auto` : undefined
        }}
      >
        <div style={{ width: `${f * 100}%`, fontSize: `${f}em` }}>
          <CardView bare style={{ ...style, bg: 'transparent', frame: 'none', radius: 0, pattern: 'none' }} text={text} />
        </div>
      </div>
    );
  }
  const card = cardLayout(style, text, aspect, bare) as ReactElement<{ style: React.CSSProperties; children?: React.ReactNode }>;
  const pattern = patternLayer(style);
  if (!pattern) return card;
  return cloneElement(
    card,
    { style: { ...card.props.style, position: 'relative', isolation: 'isolate' } },
    <div key='pattern' aria-hidden style={{ position: 'absolute', inset: 0, zIndex: -1, pointerEvents: 'none', ...pattern }} />,
    ...Children.toArray(card.props.children)
  );
}

function cardLayout(style: CardStyle, text: CardText, aspect?: number, bare = false) {
  const face = FONT_FACES[style.font];
  const outer: React.CSSProperties = {
    backgroundColor: style.bg,
    color: style.ink,
    border: FRAME_CSS[style.frame](style),
    borderRadius: `${style.radius / 16}em`,
    overflow: 'hidden',
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    fontFamily: face.body,
    width: '100%',
    boxSizing: 'border-box'
  };
  const tall: React.CSSProperties = {
    ...outer,
    aspectRatio: String(aspect ?? TALL),
    justifyContent: 'space-between',
    backgroundImage: bare ? 'none' : SHADE
  };
  const [first, rest] = split(text.header);

  if (style.layout === 'steps') {
    return (
      <div style={tall}>
        <div style={{ padding: '1.1em 1em 0', width: '100%', boxSizing: 'border-box' }}>
          <Brand text={text} />
          <div style={{ fontFamily: face.head, fontWeight: face.weight, fontSize: fit(text.header, 1.35), lineHeight: 1.1, marginTop: '0.5em' }}>
            {text.header}
          </div>
          <div style={{ color: style.accent, fontFamily: face.head, fontWeight: face.weight, fontSize: '1.9em', lineHeight: 1.1, marginTop: '0.15em' }}>
            {text.table}
          </div>
        </div>
        <div style={{ position: 'relative', width: '58%', marginTop: '0.9em' }}>
          <div
            style={{
              position: 'absolute',
              top: '-0.9em',
              left: '50%',
              transform: 'translateX(-50%)',
              background: style.accent,
              borderRadius: '50%',
              width: '1.8em',
              height: '1.8em',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1
            }}
          >
            <Pin colour='#ffffff' />
          </div>
          <div style={{ position: 'relative', background: '#fff', borderRadius: '0.9em', padding: '1.1em 0.8em 0.8em' }}>
            <Corners colour={style.accent} />
            <QrImage text={text} />
          </div>
        </div>
        <div style={{ fontSize: '0.78em', opacity: 0.9, color: style.ink, marginTop: '0.4em' }}>{text.hint}</div>
        <div
          style={{
            background: 'rgba(0,0,0,0.28)',
            width: '100%',
            display: 'flex',
            justifyContent: 'space-around',
            padding: '0.8em 0.4em',
            boxSizing: 'border-box'
          }}
        >
          {text.steps.map((label, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <div key={i} style={{ width: '30%', fontSize: '0.62em', lineHeight: 1.2 }}>
              <div
                style={{
                  margin: '0 auto 0.4em',
                  width: '2.2em',
                  height: '2.2em',
                  borderRadius: '50%',
                  border: `0.12em solid ${i === 2 ? style.accent : style.ink}`,
                  background: i === 2 ? style.accent : 'transparent',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 800,
                  fontSize: '1.1em'
                }}
              >
                {i + 1}
              </div>
              {label}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (style.layout === 'poster') {
    return (
      <div style={tall}>
        <div style={{ padding: '1em 1em 0', width: '100%', boxSizing: 'border-box' }}>
          <Brand text={text} style={{ fontSize: '0.75em', color: style.accent }} />
          <div style={{ fontFamily: face.head, fontWeight: face.weight, fontSize: fit(text.header, 3), lineHeight: 1, textTransform: 'uppercase', marginTop: '0.2em' }}>
            {first}
          </div>
          <div style={{ fontFamily: style.font === 'bold' ? 'Georgia, serif' : face.head, fontStyle: 'italic', fontWeight: 700, fontSize: fit(text.header, 1.9), lineHeight: 1, color: style.accent }}>
            {rest}
          </div>
        </div>
        <div style={{ display: 'flex', width: '100%', alignItems: 'stretch', gap: 0 }}>
          <div style={{ width: '56%', padding: '0 0 0 0.9em', boxSizing: 'border-box' }}>
            <Qr text={text} style={style} size='100%' />
          </div>
          <div
            style={{
              flex: 1,
              background: '#ffffff',
              color: '#111111',
              margin: '0.9em 0 0.9em -0.9em',
              paddingLeft: '1.2em',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'flex-start'
            }}
          >
            <div style={{ fontSize: '0.7em', fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase' }}>{text.label}</div>
            <div style={{ fontFamily: face.head, fontWeight: face.weight, fontSize: '1.9em', lineHeight: 1 }}>{text.table}</div>
          </div>
        </div>
        <div style={{ background: 'rgba(0,0,0,0.35)', width: '100%', padding: '0.6em', fontSize: '0.78em', fontWeight: 600 }}>
          {text.hint}
        </div>
      </div>
    );
  }

  if (style.layout === 'menu') {
    return (
      <div style={{ ...tall, padding: '1.2em 0.8em 1em' }}>
        <Logo text={text} size={3} round />
        <div style={{ fontFamily: face.head, fontWeight: face.weight, textTransform: 'uppercase', lineHeight: 1 }}>
          <div style={{ fontSize: fit(text.header, 1.7) }}>{first}</div>
          <div style={{ fontSize: fit(text.header, 2.5), color: style.accent }}>{rest}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5em', width: '100%' }}>
          <Fork colour={style.ink} />
          <div style={{ width: '68%' }}>
            <Qr text={text} style={style} size='100%' ring='0.3em solid #111111' />
          </div>
          <Knife colour={style.ink} />
        </div>
        <div
          style={{
            background: '#111111',
            color: '#ffffff',
            borderRadius: '2em',
            padding: '0.4em 1em 0.4em 0.5em',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5em',
            fontSize: '1.1em'
          }}
        >
          <span style={{ background: '#fff', borderRadius: '50%', padding: '0.2em', display: 'flex' }}>
            <Phone colour='#111111' />
          </span>
          Scan me{text.footer && ` · ${text.footer}`}
        </div>
      </div>
    );
  }

  if (style.layout === 'label') {
    const chip: React.CSSProperties = {
      background: '#111111',
      color: '#ffffff',
      fontFamily: 'ui-monospace, Menlo, monospace',
      fontWeight: 800,
      textTransform: 'uppercase',
      padding: '0.1em 0.35em',
      display: 'inline-block',
      lineHeight: 1.25
    };
    return (
      <div style={{ ...tall, padding: '1.1em', alignItems: 'flex-start', textAlign: 'left' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5em' }}>
            <Logo text={text} size={2.8} />
            <div style={{ ...chip, background: '#ffffff', color: '#111111', fontSize: '0.6em', padding: '0.15em 0.5em' }}>
              {text.store}
            </div>
          </div>
          <div style={{ marginTop: '0.5em' }}>
            <div style={{ ...chip, fontSize: fit(text.header, 1.6) }}>{first}</div>
          </div>
          {rest && (
            <div>
              <div style={{ ...chip, fontSize: fit(text.header, 1.6) }}>{rest}</div>
            </div>
          )}
        </div>
        <div style={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
          <Qr text={text} style={style} size='72%' />
        </div>
        {text.footer && <div style={{ ...chip, fontSize: '1.1em', alignSelf: 'center' }}>{text.footer}</div>}
      </div>
    );
  }

  if (style.layout === 'arch') {
    const serif = style.font === 'bold' ? "Georgia, 'Times New Roman', serif" : face.head;
    return (
      <div style={{ ...tall, backgroundImage: 'none', padding: '0.7em' }}>
        <div
          style={{
            flex: 1,
            width: '100%',
            boxSizing: 'border-box',
            border: `0.12em solid ${style.accent}`,
            borderRadius: '9em 9em 0.8em 0.8em',
            padding: '1.4em 0.8em 1em',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5em' }}>
            <Logo text={text} size={3.6} round ring={`0.12em solid ${style.accent}`} />
            <div style={{ fontSize: '0.7em', fontWeight: 700, letterSpacing: '0.28em', textTransform: 'uppercase' }}>
              {text.store}
            </div>
          </div>
          <div style={{ fontFamily: serif, fontStyle: 'italic', fontSize: fit(text.header, 1.4), lineHeight: 1.15 }}>{text.header}</div>
          <div style={{ width: '66%', padding: '0.5em', background: '#fff', border: `0.1em solid ${style.accent}`, borderRadius: '0.4em' }}>
            <QrImage text={text} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6em', color: style.accent }}>
            <span style={{ width: '2.2em', height: '0.1em', background: style.accent }} />
            <span style={{ fontFamily: serif, fontWeight: 700, fontSize: '1.7em', lineHeight: 1 }}>{text.table}</span>
            <span style={{ width: '2.2em', height: '0.1em', background: style.accent }} />
          </div>
          <div style={{ fontSize: '0.62em', letterSpacing: '0.2em', textTransform: 'uppercase', opacity: 0.75 }}>
            {text.hint}
          </div>
        </div>
      </div>
    );
  }

  if (style.layout === 'wave') {
    return (
      <div style={{ ...tall, backgroundImage: 'none' }}>
        <div style={{ width: '100%', color: '#ffffff' }}>
          <div style={{ background: style.accent, padding: '1.2em 1em 0.4em', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5em' }}>
            <Logo text={text} size={3.4} round />
            <div style={{ fontSize: '0.75em', fontWeight: 700, letterSpacing: '0.2em', textTransform: 'uppercase' }}>{text.store}</div>
            <div style={{ fontFamily: face.head, fontWeight: face.weight, fontSize: fit(text.header, 1.55), lineHeight: 1.1 }}>{text.header}</div>
          </div>
          <svg viewBox='0 0 100 14' preserveAspectRatio='none' style={{ display: 'block', width: '100%', height: '2em', marginTop: '-1px' }} aria-hidden>
            <path d='M0 0h100v6C78 18 56-2 34 6 20 11 8 11 0 8z' fill={style.accent} />
          </svg>
        </div>
        <div style={{ width: '56%', padding: '0.5em', background: '#fff', borderRadius: '0.9em', boxShadow: '0 0.4em 1.4em rgba(0,0,0,0.14)' }}>
          <QrImage text={text} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4em', fontSize: '0.78em', fontWeight: 600 }}>
          {text.hint && <Phone colour={style.accent} />}
          {text.hint}
        </div>
        <div style={{ background: style.accent, color: '#ffffff', width: '100%', padding: '0.5em', fontWeight: 800, fontSize: '1.35em' }}>
          {text.footer}
        </div>
      </div>
    );
  }

  if (style.layout === 'ticket') {
    return (
      <div style={tall}>
        <div style={{ padding: '1.2em 1em 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5em' }}>
          <Brand text={text} style={{ color: style.accent }} />
          <div style={{ fontFamily: face.head, fontWeight: face.weight, fontSize: fit(text.header, 1.6), lineHeight: 1.1, textTransform: 'uppercase' }}>
            {text.header}
          </div>
        </div>
        <div style={{ width: '70%', padding: '0.6em', background: '#fff', borderRadius: '0.8em' }}>
          <QrImage text={text} />
        </div>
        <div style={{ fontSize: '0.75em', fontWeight: 600, opacity: 0.9 }}>{text.hint}</div>
        <div style={{ position: 'relative', width: '100%', borderTop: `0.18em dashed ${style.accent}`, padding: '0.7em 0 0.9em' }}>
          <span style={notch('left')} />
          <span style={notch('right')} />
          <div style={{ fontSize: '0.65em', fontWeight: 700, letterSpacing: '0.35em', textTransform: 'uppercase' }}>
            {text.table === 'Counter' ? 'Order at' : text.label}
          </div>
          <div style={{ fontFamily: face.head, fontWeight: face.weight, fontSize: '2.6em', lineHeight: 1.05, color: style.accent }}>
            {text.table}
          </div>
        </div>
      </div>
    );
  }

  if (style.layout === 'glow') {
    return (
      <div
        style={{
          ...tall,
          padding: '1.2em 1em 1.1em',
          backgroundImage: `radial-gradient(circle at 50% 52%, ${style.accent}59, transparent 58%), radial-gradient(circle at 100% 0%, ${style.accent}33, transparent 45%)`
        }}
      >
        <Brand text={text} />
        <div>
          <div style={{ fontFamily: face.head, fontWeight: face.weight, fontSize: fit(text.header, 1.55), lineHeight: 1.12 }}>{text.header}</div>
          <div style={{ width: '3em', height: '0.22em', borderRadius: '1em', background: style.accent, margin: '0.6em auto 0' }} />
        </div>
        <div
          style={{
            width: '70%',
            padding: '0.6em',
            background: '#fff',
            borderRadius: '1.1em',
            border: `0.22em solid ${style.accent}`,
            boxShadow: `0 0 1.8em ${style.accent}99`
          }}
        >
          <QrImage text={text} />
        </div>
        <div style={{ fontSize: '0.78em', opacity: 0.85 }}>{text.hint}</div>
        {text.footer && (
          <div style={{ border: `0.12em solid ${style.accent}`, borderRadius: '3em', padding: '0.35em 1.4em', fontWeight: 800, fontSize: '1.3em' }}>
            {text.footer}
          </div>
        )}
      </div>
    );
  }

  if (style.layout === 'frame') {
    const onAccent = textOn(style.accent);
    return (
      <div style={{ ...tall, padding: '1.1em 1em 1.1em' }}>
        <Brand text={text} />
        <div style={{ width: '80%', marginTop: '1.9em' }}>
          <div style={{ position: 'relative', background: style.accent, borderRadius: '1.1em', padding: '0.5em' }}>
            {text.header && (
              <div
                style={{
                  position: 'absolute',
                  bottom: '100%',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  maxWidth: '100%',
                  background: style.accent,
                  color: onAccent,
                  borderRadius: '0.7em 0.7em 0 0',
                  padding: '0.35em 1em 0.2em',
                  fontFamily: face.head,
                  fontWeight: face.weight,
                  fontSize: fit(text.header, 1),
                  lineHeight: 1.1,
                  textTransform: 'uppercase',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  boxSizing: 'border-box'
                }}
              >
                {text.header}
              </div>
            )}
            <div style={{ background: '#ffffff', borderRadius: '0.7em', padding: '0.5em' }}>
              <QrImage text={text} />
            </div>
          </div>
          <div
            aria-hidden
            style={{
              width: 0,
              height: 0,
              margin: '0 auto',
              borderLeft: '0.9em solid transparent',
              borderRight: '0.9em solid transparent',
              borderTop: `0.9em solid ${style.accent}`
            }}
          />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4em', fontSize: '0.78em', fontWeight: 600 }}>
          {text.hint && <Phone colour={style.accent} />}
          {text.hint}
        </div>
        <div
          style={{
            background: style.ink,
            color: textOn(style.ink),
            borderRadius: '3em',
            padding: '0.25em 1.3em',
            fontFamily: face.head,
            fontWeight: face.weight,
            fontSize: '1.45em',
            lineHeight: 1.2
          }}
        >
          {text.table}
        </div>
      </div>
    );
  }

  if (style.layout === 'number') {
    return (
      <div style={{ ...tall, paddingTop: '1.1em' }}>
        <Brand text={text} style={{ color: style.accent }} />
        <div style={{ width: '100%', padding: '0 0.6em', boxSizing: 'border-box' }}>
          <div style={{ fontSize: '0.7em', fontWeight: 700, letterSpacing: '0.4em', textTransform: 'uppercase', opacity: 0.8 }}>
            {text.table === 'Counter' ? 'Order at' : text.label}
          </div>
          <div style={{ fontFamily: face.head, fontWeight: face.weight, fontSize: bigFit(text.table, 5.4), lineHeight: 1, color: style.accent, marginTop: '0.05em' }}>
            {text.table}
          </div>
        </div>
        <div
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: '0.8em',
            background: '#ffffff',
            color: '#111111',
            borderRadius: '1.3em 1.3em 0 0',
            padding: '0.9em 1em 1em',
            boxSizing: 'border-box',
            boxShadow: '0 -0.3em 1em rgba(0,0,0,0.1)',
            textAlign: 'left'
          }}
        >
          <div style={{ width: '48%', flexShrink: 0 }}>
            <QrImage text={text} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: face.head, fontWeight: face.weight, fontSize: fit(text.header, 1.1), lineHeight: 1.15 }}>{text.header}</div>
            {text.hint && <div style={{ fontSize: '0.62em', marginTop: '0.6em', color: '#555555', lineHeight: 1.3 }}>{text.hint}</div>}
            <div style={{ width: '2.4em', height: '0.22em', borderRadius: '1em', background: style.accent, marginTop: '0.7em' }} />
          </div>
        </div>
      </div>
    );
  }

  if (style.layout === 'badge') {
    const onAccent = textOn(style.accent);
    return (
      <div style={{ ...tall, padding: '1.2em 0.9em 1.2em' }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5em' }}>
          <Logo text={text} size={2.8} round ring={`0.1em solid ${style.accent}`} />
          <div style={{ fontFamily: face.head, fontWeight: face.weight, fontSize: fit(text.header, 1.45), lineHeight: 1.1 }}>{text.header}</div>
        </div>
        <div style={{ position: 'relative', width: '92%', aspectRatio: '1' }}>
          <svg viewBox='0 0 100 100' style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} aria-hidden>
            <circle cx='50' cy='50' r='49' fill={style.accent} />
            <circle cx='50' cy='50' r='46.6' fill='none' stroke={onAccent} strokeOpacity='0.55' strokeWidth='0.45' strokeDasharray='1.1 1.1' />
            <ArcText text={text.store.toUpperCase()} r={41.5} colour={onAccent} font={face.head} weight={800} max={160} />
            <ArcText text={text.hint.toUpperCase()} r={41.5} colour={onAccent} font={face.body} weight={600} max={130} bottom />
          </svg>
          <div
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              width: '48%',
              transform: 'translate(-50%, -50%)',
              background: '#ffffff',
              borderRadius: '0.5em',
              padding: '0.35em',
              boxSizing: 'border-box'
            }}
          >
            <QrImage text={text} />
          </div>
        </div>
        <div
          style={{
            border: `0.12em solid ${style.accent}`,
            color: style.ink,
            borderRadius: '3em',
            padding: '0.2em 1.3em',
            fontFamily: face.head,
            fontWeight: face.weight,
            fontSize: '1.4em',
            lineHeight: 1.2
          }}
        >
          {text.table}
        </div>
      </div>
    );
  }

  return (
    <div style={aspect ? { ...outer, aspectRatio: String(aspect), justifyContent: 'center' } : outer}>
      {style.band && text.header && (
        <div
          style={{
            background: style.accent,
            color: '#ffffff',
            width: '100%',
            padding: '0.9em 0.8em',
            fontWeight: 700,
            fontSize: '1.05em'
          }}
        >
          {text.header}
        </div>
      )}
      <div
        style={{
          padding: '1.2em 1.2em 1.1em',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '0.5em',
          width: '100%',
          boxSizing: 'border-box'
        }}
      >
        <Logo text={text} size={3.4} />
        <div style={{ fontSize: '0.8em', opacity: 0.7 }}>{text.store}</div>
        {!style.band && (
          <div style={{ fontWeight: 700, fontSize: '1.05em', color: style.accent }}>{text.header}</div>
        )}
        <Qr text={text} style={style} size='70%' />
        <div style={{ fontSize: '1.5em', fontWeight: 800, lineHeight: 1.1 }}>{text.footer}</div>
      </div>
    </div>
  );
}
