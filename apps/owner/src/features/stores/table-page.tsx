'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';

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

/**
 * Outlet → Table QR → Table page: what guests see first when they scan. Only owners can change it.
 * Give it a `key` that changes with each POS snapshot so the form starts again from what the POS has.
 */
export function TablePageCard({
  stored,
  assist,
  storeName,
  canEdit,
  saving,
  onSave
}: {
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

  return (
    <Card>
      <CardHeader>
        <CardTitle>Table page</CardTitle>
        <CardDescription>
          What guests see first when they scan a table or counter code. Every guest sees the same
          Google review button: Google doesn&apos;t allow asking only happy guests.
          {!canEdit && ' Only the café owner can change it.'}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-6'>
        <div className='flex items-center gap-3'>
          <Switch
            checked={page.enabled}
            disabled={!canEdit}
            onCheckedChange={(on) => set('enabled', on)}
            aria-label='Show the table page'
          />
          <span className='text-sm'>
            {page.enabled ? 'Guests see the table page first' : 'Off: guests go straight to the menu'}
          </span>
        </div>

        <fieldset disabled={!canEdit} className='grid gap-4 md:grid-cols-2'>
          <Field label='Title' hint={`Empty shows "${storeName || 'your café name'}".`}>
            <Input value={page.title} maxLength={60} onChange={(e) => set('title', e.target.value)} />
          </Field>
          <Field label='Tagline'>
            <Input value={page.tagline} maxLength={120} onChange={(e) => set('tagline', e.target.value)} />
          </Field>
          <Field label='Brand colour' hint='Used on the Order button and menu tabs.'>
            <div className='flex gap-2'>
              <input
                type='color'
                aria-label='Pick a colour'
                className='h-9 w-12 rounded border'
                value={page.colour || '#b45309'}
                onChange={(e) => set('colour', e.target.value)}
              />
              <Input value={page.colour} placeholder='#1a7f5a' onChange={(e) => set('colour', e.target.value)} />
            </div>
          </Field>
          <Field label='FSSAI licence number' hint='14 digits, shown at the bottom of the page.'>
            <Input value={page.fssai} inputMode='numeric' maxLength={14} onChange={(e) => set('fssai', e.target.value)} />
          </Field>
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
          <Field label='Cover image' hint='PNG, JPEG or WebP under 250 KB.'>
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

        <fieldset disabled={!canEdit} className='space-y-2'>
          <Label>Buttons, in the order guests see them</Label>
          {ordered.map((id) => {
            const on = shown(id);
            return (
              <div key={id} className='flex items-center gap-3 rounded-md border px-3 py-2'>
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
            under Ordering above.
          </p>
        </fieldset>

        <fieldset disabled={!canEdit} className='grid gap-4 md:grid-cols-3'>
          <Field label='Wi-Fi name'>
            <Input value={page.wifi.ssid} maxLength={32} onChange={(e) => set('wifi', { ...page.wifi, ssid: e.target.value })} />
          </Field>
          <Field label='Wi-Fi password' hint='Anyone with a table code can see it.'>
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

        <fieldset disabled={!canEdit} className='space-y-4'>
          <Field
            label='Google review link'
            hint='In your Google Business Profile, open "Ask for reviews" and copy the link. It must start with https://.'
          >
            <Input value={page.review_url} placeholder='https://g.page/r/…/review' onChange={(e) => set('review_url', e.target.value)} />
          </Field>
          <div className='space-y-2'>
            <Label>Your links (up to 6)</Label>
            {page.links.map((link, index) => (
              <div key={index} className='flex gap-2'>
                <Input
                  value={link.label}
                  placeholder='Book a table'
                  maxLength={40}
                  onChange={(e) =>
                    set('links', page.links.map((l, i) => (i === index ? { ...l, label: e.target.value } : l)))
                  }
                />
                <Input
                  value={link.url}
                  placeholder='https://'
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
                Add a link
              </Button>
            )}
          </div>
          <div className='grid gap-4 md:grid-cols-2'>
            {(['instagram', 'facebook', 'youtube', 'maps'] as const).map((network) => (
              <Field key={network} label={network === 'maps' ? 'Google Maps' : network[0].toUpperCase() + network.slice(1)}>
                <Input
                  value={page.social[network]}
                  placeholder='https://'
                  onChange={(e) => set('social', { ...page.social, [network]: e.target.value })}
                />
              </Field>
            ))}
          </div>
        </fieldset>

        {canEdit && (
          <Button disabled={saving} onClick={save}>
            Save table page
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
