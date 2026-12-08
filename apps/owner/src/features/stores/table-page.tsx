'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { SectionCard, SectionEmpty } from '@/components/layout/section-page';
import { Icons } from '@/components/icons';
import { TablePagePreview } from './table-page-preview';

/** The POS's table page settings (shared/restrovia-table-page.ts in restrovia-pos). */
export type TablePage = {
  enabled: boolean;
  title: string;
  tagline: string;
  colour: string;
  logo: string;
  cover: string;
  buttons: string[];
  wifi: { ssid: string; password: string; security: 'WPA' | 'WEP' | 'nopass' };
  review_url: string;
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
  { id: 'links', label: 'Your links' }
];

const EMPTY: TablePage = {
  enabled: false,
  title: '',
  tagline: '',
  colour: '',
  logo: '',
  cover: '',
  buttons: BUTTONS.map((b) => b.id),
  wifi: { ssid: '', password: '', security: 'WPA' },
  review_url: '',
  links: [],
  social: { instagram: '', facebook: '', youtube: '', maps: '' },
  fssai: ''
};

const MAX_LOGO = 100 * 1024;
const MAX_COVER = 250 * 1024;

function readImage(file: File, max: number): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      reject(new Error('Use a PNG, JPEG or WebP image.'));
      return;
    }
    if (file.size > max) {
      reject(new Error(`The image must be under ${Math.round(max / 1024)} KB.`));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The image could not be read.'));
    reader.readAsDataURL(file);
  });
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
  canEdit,
  saving,
  onSave
}: {
  part: TablePagePart;
  stored: Partial<TablePage> | null | undefined;
  /** The Ordering switches for Call waiter and Request bill; null when the POS doesn't send them. */
  assist: Assist | null | undefined;
  storeName: string;
  canEdit: boolean;
  saving: boolean;
  onSave: (page: TablePage, switchOn: Partial<Assist>) => void;
}) {
  const [page, setPage] = useState<TablePage>({ ...EMPTY, ...stored });
  const [assistOn, setAssistOn] = useState<Assist>(assist ?? { call_waiter: true, request_bill: true });
  const [adding, setAdding] = useState(false);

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
  const ordered = [
    ...page.buttons.filter((id) => BUTTONS.some((b) => b.id === id)),
    ...BUTTONS.map((b) => b.id).filter((id) => !page.buttons.includes(id))
  ];
  const move = (id: string, by: number) => {
    const list = page.buttons.filter((b) => b !== id);
    const at = Math.max(0, Math.min(list.length, page.buttons.indexOf(id) + by));
    list.splice(at, 0, id);
    set('buttons', list);
  };
  const image = async (key: 'logo' | 'cover', file: File | undefined, max: number) => {
    if (!file) return;
    try {
      set(key, await readImage(file, max));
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
    <div className='grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_240px]'>
      <div className='min-w-0 space-y-4'>{content}</div>
      <aside className='hidden lg:sticky lg:top-4 lg:block'>
        <p className='text-muted-foreground mb-3 text-[11px] font-semibold tracking-[0.1em] uppercase'>
          Preview
        </p>
        <TablePagePreview page={page} storeName={storeName} assist={assistOn} />
      </aside>
    </div>
  );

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
            <Field label='Title' hint={`Shown at the top of the page. Empty shows "${storeName || 'your café name'}".`}>
              <Input value={page.title} maxLength={60} onChange={(e) => set('title', e.target.value)} />
            </Field>
            <Field label='Tagline' hint='Optional. Shown under the title.'>
              <Input value={page.tagline} maxLength={120} onChange={(e) => set('tagline', e.target.value)} />
            </Field>
          </fieldset>
        </SectionCard>

        <SectionCard icon='palette' tone='cyan' title='Brand colour' description='Used on the Order button and the menu tabs.'>
          <fieldset disabled={!canEdit} className='flex max-w-sm gap-2'>
            <input
              type='color'
              aria-label='Pick a colour'
              className='h-9 w-12 rounded border'
              value={page.colour || '#b45309'}
              onChange={(e) => set('colour', e.target.value)}
            />
            <Input value={page.colour} placeholder='#1a7f5a' onChange={(e) => set('colour', e.target.value)} />
          </fieldset>
        </SectionCard>

        <SectionCard icon='media' tone='cyan' title='Logo & cover photo'>
          <fieldset disabled={!canEdit} className='grid gap-4 md:grid-cols-2'>
            <Field label='Logo' hint='PNG, JPEG or WebP under 100 KB.'>
              <div className='flex items-center gap-2'>
                {page.logo && (
                  <div
                    aria-hidden
                    className='h-10 w-10 shrink-0 rounded-full bg-contain bg-center bg-no-repeat'
                    style={{ backgroundImage: `url(${page.logo})` }}
                  />
                )}
                <Input type='file' accept='image/png,image/jpeg,image/webp' onChange={(e) => void image('logo', e.target.files?.[0], MAX_LOGO)} />
                {page.logo && (
                  <Button type='button' variant='ghost' size='sm' onClick={() => set('logo', '')}>
                    Remove
                  </Button>
                )}
              </div>
            </Field>
            <Field label='Cover photo' hint='PNG, JPEG or WebP under 250 KB.'>
              <div className='flex items-center gap-2'>
                <Input type='file' accept='image/png,image/jpeg,image/webp' onChange={(e) => void image('cover', e.target.files?.[0], MAX_COVER)} />
                {page.cover && (
                  <Button type='button' variant='ghost' size='sm' onClick={() => set('cover', '')}>
                    Remove
                  </Button>
                )}
              </div>
            </Field>
          </fieldset>
        </SectionCard>

        <SectionCard
          icon='adjustments'
          tone='cyan'
          title='Buttons'
          description='Tick the buttons guests see, and put them in order.'
        >
          <fieldset disabled={!canEdit} className='space-y-2'>
            {ordered.map((id) => {
              const on = shown(id);
              return (
                <div key={id} className='flex items-center gap-3 rounded-lg border px-3 py-2'>
                  <Checkbox
                    checked={on}
                    aria-label={`Show ${BUTTONS.find((b) => b.id === id)?.label}`}
                    onCheckedChange={(checked) => toggle(id, checked === true)}
                  />
                  <span className='flex-1 text-sm'>{BUTTONS.find((b) => b.id === id)?.label}</span>
                  <Button type='button' size='sm' variant='ghost' disabled={!on} onClick={() => move(id, -1)} aria-label='Move up'>
                    ↑
                  </Button>
                  <Button type='button' size='sm' variant='ghost' disabled={!on} onClick={() => move(id, 1)} aria-label='Move down'>
                    ↓
                  </Button>
                </div>
              );
            })}
            <p className='text-muted-foreground text-xs'>
              Call waiter and Request bill show only on table codes. Ticking either one also switches it on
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
