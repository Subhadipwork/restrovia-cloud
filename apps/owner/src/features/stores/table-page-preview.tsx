'use client';

import { Android } from '@/components/ui/android';
import type { TablePage } from './table-page';

const SOCIAL: Record<keyof TablePage['social'], string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  youtube: 'YouTube',
  maps: 'Directions'
};

const https = (url: string) => /^https:\/\/\S+$/i.test(url.trim());

/** Width and height of the Android frame, and where its screen sits inside it. */
const FRAME = { width: 433, height: 882, screen: { x: 9, y: 14, width: 360, height: 800 } };
const pct = (part: number, whole: number) => `${(part / whole) * 100}%`;

/**
 * The guest's table page as it looks on a phone, drawn from the form as the owner types. It follows
 * the guest page in gateway/site/order.js; Call waiter and Request bill show as on a table code.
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
  const accent = /^#[0-9a-f]{6}$/i.test(page.colour) ? page.colour : '#b45309';
  const buttons: { label: string; primary?: boolean; wifi?: boolean }[] = [];
  for (const kind of page.buttons) {
    if (kind === 'order') buttons.push({ label: 'Order', primary: true });
    else if (kind === 'call_waiter' && assist.call_waiter) buttons.push({ label: 'Call waiter' });
    else if (kind === 'request_bill' && assist.request_bill)
      buttons.push({ label: 'Request the bill' });
    else if (kind === 'wifi' && page.wifi.ssid) buttons.push({ label: 'Wi-Fi', wifi: true });
    else if (kind === 'review' && https(page.review_url))
      buttons.push({ label: 'Review us on Google' });
    else if (kind === 'links') {
      for (const link of page.links)
        if (link.label && https(link.url)) buttons.push({ label: link.label });
    }
  }
  const social = (Object.keys(SOCIAL) as (keyof TablePage['social'])[]).filter((n) =>
    https(page.social[n])
  );
  const { screen } = FRAME;

  return (
    <div
      className='relative mx-auto w-full max-w-[260px]'
      style={{ aspectRatio: `${FRAME.width} / ${FRAME.height}` }}
      aria-label='Preview of the table page'
      role='img'
    >
      <Android className='absolute inset-0 size-full' />
      <div
        className='absolute overflow-y-auto bg-white text-stone-900 [scrollbar-width:none]'
        style={{
          left: pct(screen.x, FRAME.width),
          top: pct(screen.y, FRAME.height),
          width: pct(screen.width, FRAME.width),
          height: pct(screen.height, FRAME.height),
          borderRadius: '9% / 4%'
        }}
      >
        {!page.enabled ? (
          <div className='flex h-full flex-col items-center justify-center gap-2 p-4 text-center'>
            <p className='text-[11px] font-semibold'>{storeName || 'Your café'}</p>
            <p className='text-[9px] text-stone-500'>
              The table page is off, so guests go straight to the menu.
            </p>
          </div>
        ) : (
          <div className='pb-4 text-[9px]'>
            {page.cover ? (
              <div
                className='h-20 w-full bg-cover bg-center'
                style={{ backgroundImage: `url(${page.cover})` }}
              />
            ) : (
              <div className='h-8 w-full' style={{ background: `${accent}22` }} />
            )}
            <div className='flex flex-col items-center gap-1 px-3 pt-2 text-center'>
              {page.logo && (
                <div
                  className='-mt-7 size-10 rounded-full border-2 border-white bg-white bg-contain bg-center bg-no-repeat shadow-sm'
                  style={{ backgroundImage: `url(${page.logo})` }}
                />
              )}
              <p className='text-[13px] leading-tight font-semibold'>
                {page.title || storeName || 'Your café'}
              </p>
              {page.tagline && <p className='text-stone-500'>{page.tagline}</p>}
              <span className='rounded-full border px-1.5 py-px text-[8px] text-stone-600'>
                Table 1
              </span>
            </div>
            <div className='mt-3 space-y-1.5 px-3'>
              {buttons.map((button, index) => (
                <div key={`${button.label}-${index}`}>
                  <div
                    className='rounded-lg border px-2 py-1.5 text-center font-medium transition-colors duration-150'
                    style={
                      button.primary
                        ? { background: accent, borderColor: accent, color: '#fff' }
                        : undefined
                    }
                  >
                    {button.label}
                  </div>
                  {button.wifi && (
                    <div className='mt-1 rounded-lg bg-stone-100 px-2 py-1 text-center text-stone-600'>
                      {page.wifi.ssid}
                      {page.wifi.security !== 'nopass' && page.wifi.password
                        ? ' · tap to join'
                        : ''}
                    </div>
                  )}
                </div>
              ))}
              {buttons.length === 0 && (
                <p className='text-center text-stone-500'>No buttons yet.</p>
              )}
            </div>
            {social.length > 0 && (
              <div className='mt-3 flex flex-wrap justify-center gap-1 px-3'>
                {social.map((network) => (
                  <span key={network} className='rounded-full border px-1.5 py-px text-[8px]'>
                    {SOCIAL[network]}
                  </span>
                ))}
              </div>
            )}
            {page.fssai && (
              <p className='mt-3 text-center text-[8px] text-stone-500'>
                FSSAI Lic. No. {page.fssai}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
