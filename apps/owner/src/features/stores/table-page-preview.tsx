'use client';

import { useEffect, useRef, useState } from 'react';
import {
  IconBell,
  IconBrandWhatsapp,
  IconChevronRight,
  IconLink,
  IconMapPin,
  IconReceipt,
  IconStar,
  IconToolsKitchen2,
  IconWifi
} from '@tabler/icons-react';
import { Android } from '@/components/ui/android';
import { cn } from '@/lib/utils';
import type { TablePage } from './table-page';

/** How each button looks on the guest page (gateway/site/order.css in restrovia-pos). */
export const BUTTON_LOOK: Record<string, { Icon: typeof IconBell; colour: string }> = {
  order: { Icon: IconToolsKitchen2, colour: '#f97316' },
  call_waiter: { Icon: IconBell, colour: '#3b82f6' },
  request_bill: { Icon: IconReceipt, colour: '#10b981' },
  wifi: { Icon: IconWifi, colour: '#8b5cf6' },
  review: { Icon: IconStar, colour: '#f59e0b' },
  links: { Icon: IconLink, colour: '#ec4899' },
  location: { Icon: IconMapPin, colour: '#ef4444' },
  whatsapp: { Icon: IconBrandWhatsapp, colour: '#25d366' }
};

export type IconStyle = 'soft' | 'solid' | 'plain' | 'emoji' | 'google' | 'custom';

export const ICON_STYLES: { id: IconStyle; label: string }[] = [
  { id: 'soft', label: 'Soft' },
  { id: 'solid', label: 'Colourful' },
  { id: 'plain', label: 'Simple' },
  { id: 'emoji', label: 'Emoji' }
];

const EMOJI: Record<string, string> = { order: '🍽️', call_waiter: '🛎️', request_bill: '🧾', wifi: '📶', review: '⭐', links: '🔗', location: '📍', whatsapp: '💬' };

const GoogleG = () => (
  <svg viewBox='0 0 48 48' className='size-[55%]' aria-hidden>
    <path fill='#4285F4' d='M45.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11.8c-.5 2.8-2 5.1-4.4 6.6v5.5h7.1c4.2-3.8 6.6-9.5 6.6-16.1z' />
    <path fill='#34A853' d='M24 46c5.9 0 10.9-2 14.6-5.3l-7.1-5.5c-2 1.3-4.5 2.1-7.5 2.1-5.7 0-10.6-3.9-12.3-9.1H4.3v5.7C8 41.1 15.4 46 24 46z' />
    <path fill='#FBBC05' d='M11.7 28.2c-.4-1.3-.7-2.7-.7-4.2s.3-2.9.7-4.2v-5.7H4.3C2.8 17.1 2 20.4 2 24s.8 6.9 2.3 9.9z' />
    <path fill='#EA4335' d='M24 10.7c3.2 0 6.1 1.1 8.4 3.3l6.3-6.3C34.9 4.2 29.9 2 24 2 15.4 2 8 6.9 4.3 14.1l7.4 5.7c1.7-5.2 6.6-9.1 12.3-9.1z' />
  </svg>
);

/** A button's icon as gateway/site/order.css draws it. `size` sets the circle or tile. */
export function ButtonIcon({
  kind,
  look = 'soft',
  src,
  className
}: {
  kind: string;
  look?: IconStyle;
  /** The owner's own image, for the `custom` look. */
  src?: string;
  className: string;
}) {
  const { Icon, colour } = BUTTON_LOOK[kind];
  const base = cn('flex shrink-0 items-center justify-center rounded-full', className);
  if (look === 'custom' && src)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt='' className={cn('shrink-0 rounded-[27%] object-contain', className)} />;
  if (look === 'emoji')
    return (
      <span className={cn(base, 'text-[1.5em] leading-none')} aria-hidden>
        {EMOJI[kind]}
      </span>
    );
  if (look === 'google' && kind === 'review')
    return (
      <span className={cn(base, 'border border-black/10 bg-white')}>
        <GoogleG />
      </span>
    );
  if (look === 'solid')
    return (
      <span
        className={cn(base, 'rounded-[30%] text-white')}
        style={{ background: `linear-gradient(135deg, ${colour}, color-mix(in srgb, ${colour} 65%, #000))` }}
      >
        <Icon className='size-[45%]' stroke={2} />
      </span>
    );
  if (look === 'plain')
    return (
      <span className={base}>
        <Icon className='size-[55%]' stroke={1.7} />
      </span>
    );
  return (
    <span className={base} style={{ background: `${colour}29`, color: colour }}>
      <Icon className='size-[45%]' stroke={2} />
    </span>
  );
}

/** A round button at the top of the page; only the colourful style keeps its own background. */
function RoundIcon({ kind, look, src }: { kind: string; look?: IconStyle; src?: string }) {
  if (look === 'solid') return <ButtonIcon kind={kind} look='solid' className='size-[38px] !rounded-full' />;
  const { Icon } = BUTTON_LOOK[kind];
  return (
    <span className='flex size-[38px] shrink-0 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur'>
      {look === 'custom' && src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt='' className='size-6 object-contain' />
      ) : look === 'emoji' ? (
        <span className='text-xl leading-none'>{EMOJI[kind]}</span>
      ) : (
        <Icon className='size-5' stroke={2} />
      )}
    </span>
  );
}

const SOCIAL: Record<keyof TablePage['social'], string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  youtube: 'YouTube',
  maps: 'Directions'
};

export const https = (url: string) => /^https:\/\/\S+$/i.test(url.trim());

/** What the POS accepts for the WhatsApp button: a country code, then the number. */
export const isWhatsApp = (value: string) => /^\+[1-9]\d{7,14}$/.test(value.replace(/[\s().-]/g, ''));

/** Light page colours get dark text and light buttons; dark ones the other way round. */
export function isDark(colour: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b <= 0.5;
}

/** Width and height of the Android frame, and where its screen sits inside it. */
const FRAME = { width: 433, height: 882, screen: { x: 9, y: 14, width: 360, height: 800 } };
const pct = (part: number, whole: number) => `${(part / whole) * 100}%`;

const SERIF = 'Georgia, "Times New Roman", serif';
const LETTERING: Record<
  TablePage['style'],
  { title: React.CSSProperties; label: React.CSSProperties }
> = {
  default: { title: {}, label: {} },
  classic: {
    title: { fontFamily: SERIF, fontVariant: 'small-caps', letterSpacing: '0.03em' },
    label: { fontFamily: SERIF, fontVariant: 'small-caps', letterSpacing: '0.03em' }
  },
  editorial: {
    title: { fontFamily: SERIF, fontSize: 28, fontWeight: 500 },
    label: { fontFamily: SERIF, fontWeight: 500 }
  },
  modern: {
    title: { textTransform: 'uppercase', letterSpacing: '0.08em', fontSize: 20, fontWeight: 800 },
    label: { textTransform: 'uppercase', letterSpacing: '0.08em', fontSize: 13, fontWeight: 700 }
  }
};

/**
 * The guest's table page on a phone, drawn from the form as the owner types. It is laid out at the
 * phone's own size and scaled to fit, so it matches gateway/site/order.css in restrovia-pos.
 */
export function TablePagePreview({
  page,
  storeName,
  assist
}: {
  page: TablePage;
  storeName: string;
  assist: { call_waiter: boolean; request_bill: boolean };
}) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.6);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const fit = () => setScale((node.clientWidth * FRAME.screen.width) / FRAME.width / 360);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const colour = /^#[0-9a-f]{6}$/i.test(page.colour) ? page.colour : '#fafafa';
  const darkPage = isDark(colour);
  const darkCards = page.tint === 'dark' || (page.tint !== 'light' && darkPage);
  const text = darkPage ? '#ffffff' : '#1c1917';
  const muted = darkPage ? 'rgba(255,255,255,0.72)' : 'rgba(28,25,23,0.68)';
  const letters = LETTERING[page.style] ?? LETTERING.default;

  const buttons: { kind: string; label: string }[] = [];
  for (const kind of page.buttons) {
    if (kind === 'order') buttons.push({ kind, label: 'Order' });
    else if (kind === 'call_waiter' && assist.call_waiter)
      buttons.push({ kind, label: 'Call waiter' });
    else if (kind === 'request_bill' && assist.request_bill)
      buttons.push({ kind, label: 'Request the bill' });
    else if (kind === 'wifi' && page.wifi.ssid) buttons.push({ kind, label: 'Wi-Fi' });
    else if (kind === 'review' && https(page.review_url))
      buttons.push({ kind, label: 'Review us on Google' });
    else if (kind === 'links') {
      for (const link of page.links)
        if (link.label && https(link.url)) buttons.push({ kind, label: link.label });
    }
  }
  // Round buttons at the top of the page, not cards.
  const contact = page.buttons.filter(
    (kind) =>
      (kind === 'location' && https(page.social.maps)) ||
      (kind === 'whatsapp' && isWhatsApp(page.whatsapp ?? ''))
  );
  const social = (Object.keys(SOCIAL) as (keyof TablePage['social'])[]).filter(
    (n) => https(page.social[n]) && !(n === 'maps' && page.buttons.includes('location'))
  );
  const { screen } = FRAME;

  return (
    <div
      ref={box}
      className='relative mx-auto w-full'
      style={{ aspectRatio: `${FRAME.width} / ${FRAME.height}` }}
      aria-label='Preview of the table page'
      role='img'
    >
      <Android className='absolute inset-0 size-full' />
      <div
        className='absolute overflow-hidden'
        style={{
          left: pct(screen.x, FRAME.width),
          top: pct(screen.y, FRAME.height),
          width: pct(screen.width, FRAME.width),
          height: pct(screen.height, FRAME.height),
          borderRadius: '9% / 4%'
        }}
      >
        <div
          className='h-[800px] w-[360px] origin-top-left overflow-y-auto font-sans text-[16px] leading-[1.45] [scrollbar-width:none]'
          style={{ transform: `scale(${scale})`, background: colour, color: text }}
        >
          {!page.enabled ? (
            <div className='flex h-full flex-col items-center justify-center gap-3 p-8 text-center'>
              <p className='text-xl font-semibold'>{storeName || 'Your café'}</p>
              <p style={{ color: muted }}>
                The table page is off, so guests go straight to the menu.
              </p>
            </div>
          ) : (
            <div className='relative pb-6'>
              <div className='absolute top-3 right-3 z-10 flex items-center gap-2'>
                {contact.map((kind) => (
                  <RoundIcon key={kind} kind={kind} look={page.icons?.[kind]} src={page.custom_icons?.[kind]} />
                ))}
                <span className='rounded-full bg-black/40 px-3 py-1.5 text-[13px] font-medium text-white backdrop-blur'>
                  English
                </span>
              </div>
              {page.cover && (
                <div
                  className='h-[200px] w-full bg-cover bg-center'
                  style={{ backgroundImage: `url(${page.cover})` }}
                />
              )}
              <div className='px-4'>
                <div
                  className={cn(
                    'flex items-center gap-3.5',
                    page.cover ? 'pt-1' : 'pt-[60px]',
                    !page.logo && 'justify-center text-center'
                  )}
                >
                  {page.logo && (
                    <div
                      className={cn(
                        'size-24 shrink-0 rounded-full border-[3px] bg-white bg-cover bg-center shadow-[0_4px_12px_rgba(0,0,0,0.2)] transition-transform duration-300',
                        page.cover && '-mt-12'
                      )}
                      style={{ backgroundImage: `url(${page.logo})`, borderColor: colour }}
                    />
                  )}
                  <div className='min-w-0'>
                    <p
                      className='text-[22px] leading-tight font-semibold break-words'
                      style={letters.title}
                    >
                      {page.title || storeName || 'Your café'}
                    </p>
                    {page.tagline && (
                      <p className='mt-0.5 text-[15px] leading-snug' style={{ color: muted }}>
                        {page.tagline}
                      </p>
                    )}
                    <span
                      className='mt-1.5 inline-block rounded-full px-2.5 py-0.5 text-[13.5px]'
                      style={{
                        background: darkPage ? 'rgba(255,255,255,0.12)' : 'rgba(28,25,23,0.08)',
                        color: muted
                      }}
                    >
                      Table 1
                    </span>
                  </div>
                </div>
                <div className='mt-3 grid gap-3'>
                  {buttons.map((button, index) => {
                    return (
                      <div
                        key={`${button.label}-${index}`}
                        className='flex items-center gap-3 rounded-2xl border-[0.5px] px-4 py-3.5 shadow-[0_3px_6px_rgba(0,0,0,0.1)] transition-colors duration-200'
                        style={{
                          background: darkCards ? '#262626' : '#ffffff',
                          color: darkCards ? '#ffffff' : '#1c1917',
                          borderColor: darkCards ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'
                        }}
                      >
                        <ButtonIcon kind={button.kind} look={page.icons?.[button.kind]} src={page.custom_icons?.[button.kind]} className='size-11' />
                        <span
                          className='min-w-0 flex-1 text-[15px] leading-snug font-semibold'
                          style={letters.label}
                        >
                          {button.label}
                        </span>
                        <IconChevronRight
                          className='size-5 shrink-0'
                          style={{
                            color: darkCards ? 'rgba(255,255,255,0.45)' : 'rgba(28,25,23,0.35)'
                          }}
                        />
                      </div>
                    );
                  })}
                  {buttons.length === 0 && (
                    <p className='text-center text-sm' style={{ color: muted }}>
                      No buttons yet.
                    </p>
                  )}
                </div>
                {social.length > 0 && (
                  <div className='mt-5 flex flex-wrap justify-center gap-2'>
                    {social.map((network) => (
                      <span
                        key={network}
                        className='rounded-full border px-3 py-1 text-[13px]'
                        style={{
                          borderColor: darkPage ? 'rgba(255,255,255,0.22)' : 'rgba(28,25,23,0.22)'
                        }}
                      >
                        {SOCIAL[network]}
                      </span>
                    ))}
                  </div>
                )}
                {page.fssai && (
                  <p className='mt-5 text-center text-[13px]' style={{ color: muted }}>
                    FSSAI Lic. No. {page.fssai}
                  </p>
                )}
                <a
                  href='https://restrovia.in'
                  target='_blank'
                  rel='noopener'
                  aria-label='Restrovia'
                  className='mx-auto flex w-max items-center gap-1.5 pt-6 text-[17px] font-bold tracking-tight'
                  style={{ color: muted }}
                >
                  <svg viewBox='0 0 64 64' className='size-[22px]' aria-hidden>
                    <path
                      d='M32 6.5A25.5 25.5 0 1 0 57.5 32M26 45V24m0 8c2-5 6-8 12-8'
                      fill='none'
                      stroke='currentColor'
                      strokeWidth={6}
                      strokeLinecap='round'
                      strokeLinejoin='round'
                    />
                    <circle cx={50} cy={14} r={4.7} fill='#f59e0b' />
                  </svg>
                  restrovia
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
