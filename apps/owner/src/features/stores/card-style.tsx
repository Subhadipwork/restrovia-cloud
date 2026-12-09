'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';

export type CardLayout = 'stack' | 'steps' | 'poster' | 'menu' | 'label';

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
};

type Template = { id: string; name: string; hint: string; style: Omit<CardStyle, 'template'> };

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
  }
];

export const CUSTOM_ID = 'custom';

export function templateStyle(id: string): CardStyle {
  const found = CARD_TEMPLATES.find((t) => t.id === id) ?? CARD_TEMPLATES[0];
  return { template: found.id, ...found.style };
}

const HEX = /^#[0-9a-f]{6}$/i;
const FRAMES = ['none', 'thin', 'dashed', 'solid'] as const;
const LAYOUTS = ['stack', 'steps', 'poster', 'menu', 'label'] as const;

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
    panel: typeof v.panel === 'boolean' ? v.panel : base.panel
  };
}

const storageKey = (storeId: string) => `restrovia.table-qr.card-style.${storeId}`;

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener('storage', fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', fn);
  };
};

/** The chosen card style, kept in this browser for this café. */
export function useCardStyle(storeId: string) {
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(storageKey(storeId));
      } catch {
        return null;
      }
    },
    () => null
  );
  const style = useMemo(() => {
    try {
      return raw ? clean(JSON.parse(raw)) : templateStyle('forest');
    } catch {
      return templateStyle('forest');
    }
  }, [raw]);

  const update = useCallback(
    (next: CardStyle) => {
      try {
        localStorage.setItem(storageKey(storeId), JSON.stringify(next));
      } catch {
        /* storage full or blocked: the style cannot be saved */
      }
      listeners.forEach((fn) => fn());
    },
    [storeId]
  );
  return [style, update] as const;
}

const FRAME_CSS: Record<CardStyle['frame'], (c: CardStyle) => string> = {
  none: () => 'none',
  thin: () => '1px solid #d4d4d4',
  dashed: () => '1px dashed #bbbbbb',
  solid: (c) => `3px solid ${c.accent}`
};

export type CardText = {
  store: string;
  header: string;
  /** The table's name on its own, e.g. "T4" or "Counter". */
  table: string;
  footer: string;
  qr: string | null;
  alt: string;
};

const STEPS = ['Scan the QR code', 'Open the table page', 'Order or call staff'];
const DISPLAY = "'Arial Black','Helvetica Neue',Arial,sans-serif";
const SANS = 'system-ui, sans-serif';

/** First word and the rest, so a headline can be styled in two parts. */
function split(header: string): [string, string] {
  const words = header.trim().split(/\s+/);
  return [words[0] ?? '', words.slice(1).join(' ')];
}

function Qr({ text, style, size, ring }: { text: CardText; style: CardStyle; size: string; ring?: string }) {
  return (
    <div
      style={{
        background: '#ffffff',
        padding: style.panel ? '0.6em' : 0,
        borderRadius: '0.7em',
        width: size,
        aspectRatio: '1',
        boxSizing: 'border-box',
        display: 'flex',
        border: ring
      }}
    >
      {text.qr ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={text.qr} alt={text.alt} style={{ width: '100%', height: '100%' }} />
      ) : null}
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

/** One card. Sizes are in em, so the caller sets the font size to scale it (preview or print). */
export function CardView({ style, text }: { style: CardStyle; text: CardText }) {
  const outer: React.CSSProperties = {
    background: style.bg,
    color: style.ink,
    border: FRAME_CSS[style.frame](style),
    borderRadius: `${style.radius / 16}em`,
    overflow: 'hidden',
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    fontFamily: SANS,
    width: '100%',
    boxSizing: 'border-box'
  };
  const tall: React.CSSProperties = { ...outer, aspectRatio: '0.6', justifyContent: 'space-between' };
  const [first, rest] = split(text.header);

  if (style.layout === 'steps') {
    return (
      <div style={tall}>
        <div style={{ padding: '1.1em 1em 0', width: '100%', boxSizing: 'border-box' }}>
          <div style={{ fontSize: '0.8em', fontWeight: 700, letterSpacing: '0.18em', textTransform: 'uppercase' }}>
            {text.store}
          </div>
          <div style={{ fontFamily: DISPLAY, fontWeight: 900, fontSize: '1.35em', lineHeight: 1.1, marginTop: '0.5em' }}>
            {text.header}
          </div>
          <div style={{ color: style.accent, fontFamily: DISPLAY, fontWeight: 900, fontSize: '1.9em', lineHeight: 1.1, marginTop: '0.15em' }}>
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
            {text.qr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={text.qr} alt={text.alt} style={{ width: '100%', display: 'block' }} />
            ) : (
              <div style={{ aspectRatio: '1' }} />
            )}
          </div>
        </div>
        <div style={{ fontSize: '0.78em', opacity: 0.9, color: style.ink, marginTop: '0.4em' }}>Scan with your phone camera</div>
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
          {STEPS.map((label, i) => (
            <div key={label} style={{ width: '30%', fontSize: '0.62em', lineHeight: 1.2 }}>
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
          <div style={{ fontSize: '0.75em', fontWeight: 700, letterSpacing: '0.2em', textTransform: 'uppercase', color: style.accent }}>
            {text.store}
          </div>
          <div style={{ fontFamily: DISPLAY, fontWeight: 900, fontSize: '3em', lineHeight: 1, textTransform: 'uppercase', marginTop: '0.2em' }}>
            {first}
          </div>
          <div style={{ fontFamily: 'Georgia, serif', fontStyle: 'italic', fontWeight: 700, fontSize: '1.9em', lineHeight: 1, color: style.accent }}>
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
            <div style={{ fontSize: '0.7em', fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase' }}>Table</div>
            <div style={{ fontFamily: DISPLAY, fontWeight: 900, fontSize: '1.9em', lineHeight: 1 }}>{text.table}</div>
          </div>
        </div>
        <div style={{ background: 'rgba(0,0,0,0.35)', width: '100%', padding: '0.6em', fontSize: '0.78em', fontWeight: 600 }}>
          Scan with your phone camera
        </div>
      </div>
    );
  }

  if (style.layout === 'menu') {
    return (
      <div style={{ ...tall, padding: '1.2em 0.8em 1em' }}>
        <div style={{ fontFamily: DISPLAY, fontWeight: 900, textTransform: 'uppercase', lineHeight: 1 }}>
          <div style={{ fontSize: '1.7em' }}>{first}</div>
          <div style={{ fontSize: '2.5em', color: style.accent }}>{rest}</div>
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
          Scan me · {text.table}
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
          <div style={{ ...chip, background: '#ffffff', color: '#111111', fontSize: '0.6em', padding: '0.15em 0.5em' }}>
            {text.store}
          </div>
          <div style={{ marginTop: '0.5em' }}>
            <div style={{ ...chip, fontSize: '1.6em' }}>{first}</div>
          </div>
          {rest && (
            <div>
              <div style={{ ...chip, fontSize: '1.6em' }}>{rest}</div>
            </div>
          )}
        </div>
        <div style={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
          <Qr text={text} style={style} size='72%' />
        </div>
        <div style={{ ...chip, fontSize: '1.1em', alignSelf: 'center' }}>{text.footer}</div>
      </div>
    );
  }

  return (
    <div style={outer}>
      {style.band && (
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
