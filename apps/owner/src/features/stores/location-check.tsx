'use client';

import { LOCATION_RADII, type TableQrAction, type TableQrLocation } from '@restrovia/shared';
import { IconCurrentLocation, IconSearch } from '@tabler/icons-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { LocationMap, round6, searchPlace, type LatLng } from './location-map';

const OFF: TableQrLocation = {
  enabled: false,
  lat: null,
  lng: null,
  radius_m: 300,
  unsure: 'staff'
};
/** Past this, a phone's reading is too vague to judge (as on the POS). */
const USEFUL_ACCURACY_M = 2000;

const rad = (d: number) => (d * Math.PI) / 180;

/** Metres between two points on the Earth (haversine), as the POS measures them. */
function distanceMeters(a: LatLng, b: LatLng): number {
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function here(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) reject(new Error('unsupported'));
    else
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 15_000
      });
  });
}

const locateError = (err: unknown) =>
  (err as GeolocationPositionError)?.code === 1
    ? 'Location is blocked for this site. Allow it in the browser, or place the pin by hand.'
    : 'Couldn’t find this device’s location. Place the pin by hand.';

/**
 * Outlet → Table QR → Ordering → Location check: refuse orders from phones outside the café, such
 * as from a photo of a table's code. Only owners change it; the POS checks every order.
 */
export function LocationCheckCard({
  stored,
  gatewayReady,
  canEdit,
  saving,
  onSave
}: {
  stored: TableQrLocation | null | undefined;
  /** False until the ordering server passes guests' locations on. */
  gatewayReady: boolean;
  canEdit: boolean;
  saving: boolean;
  onSave: (actions: TableQrAction[]) => void;
}) {
  const [location, setLocation] = useState<TableQrLocation>(stored ?? OFF);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<null | 'search' | 'locate' | 'test'>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [test, setTest] = useState<string | null>(null);
  const pin =
    location.lat !== null && location.lng !== null
      ? { lat: location.lat, lng: location.lng }
      : null;
  const known = !!stored;
  const off = !canEdit || saving;
  const setPin = (p: LatLng) => {
    setLocation((prev) => ({ ...prev, ...round6(p) }));
    setTest(null);
  };

  const locate = async () => {
    setBusy('locate');
    setMessage(null);
    try {
      const pos = await here();
      setPin({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    } catch (err) {
      setMessage(locateError(err));
    }
    setBusy(null);
  };
  const search = async () => {
    const q = query.trim();
    if (!q) return;
    setBusy('search');
    setMessage(null);
    const hit = await searchPlace(q).catch(() => null);
    setBusy(null);
    if (hit) setPin(hit);
    else setMessage('No place found. Try the area and city, or place the pin by hand.');
  };
  const tryHere = async () => {
    if (!pin) return;
    setBusy('test');
    setTest(null);
    try {
      const { coords } = await here();
      const metres = distanceMeters(pin, { lat: coords.latitude, lng: coords.longitude });
      const away = `This device is about ${Math.round(metres / 10) * 10} m from the pin`;
      const accuracy = Math.round(coords.accuracy);
      if (
        accuracy > USEFUL_ACCURACY_M ||
        (metres > location.radius_m && metres - accuracy <= location.radius_m)
      ) {
        setTest(
          `${away}, but its location is only good to ${accuracy} m: an order would count as unsure.`
        );
      } else {
        setTest(
          `${away}: an order from here would be ${metres <= location.radius_m ? 'accepted' : 'refused'}.`
        );
      }
    } catch (err) {
      setTest(locateError(err));
    }
    setBusy(null);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Location check</CardTitle>
        <CardDescription>
          {!known
            ? 'Update the POS to see and change this here.'
            : 'Refuse orders from phones outside the café, such as from a photo of a table’s code. Guests are asked for their location when they send an order; it is checked and never stored.'}
          {!canEdit && known && ' Only the café owner can change it.'}
        </CardDescription>
      </CardHeader>
      {known && (
        <CardContent className='flex flex-col gap-4'>
          {location.enabled && !gatewayReady && (
            <p className='rounded-lg border border-amber-500 bg-amber-500/10 p-3 text-sm'>
              The ordering server isn’t passing guests’ locations on yet, so orders aren’t checked.
              The check starts by itself once Restrovia updates it.
            </p>
          )}
          <div className='flex items-start justify-between gap-4'>
            <div>
              <Label htmlFor='location-check'>Check the guest’s location</Label>
              <p className='text-muted-foreground text-xs'>
                Table and counter codes. Calling a waiter and asking for the bill are not checked.
              </p>
            </div>
            <Switch
              id='location-check'
              aria-label='Check the guest’s location'
              checked={location.enabled}
              disabled={off}
              onCheckedChange={(enabled) => setLocation((prev) => ({ ...prev, enabled }))}
            />
          </div>
          {canEdit && (
            <div className='flex flex-wrap gap-2'>
              <Input
                aria-label='Search for the café’s address'
                placeholder='Search the café’s address'
                className='min-w-0 flex-1'
                value={query}
                disabled={off}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void search();
                  }
                }}
              />
              <Button
                type='button'
                variant='outline'
                disabled={off || !!busy || !query.trim()}
                onClick={() => void search()}
              >
                <IconSearch />
                {busy === 'search' ? 'Searching…' : 'Search'}
              </Button>
              <Button
                type='button'
                variant='outline'
                disabled={off || !!busy}
                onClick={() => void locate()}
              >
                <IconCurrentLocation />
                {busy === 'locate' ? 'Finding…' : 'Use my location'}
              </Button>
            </div>
          )}
          <LocationMap value={pin} radius={location.radius_m} readOnly={!canEdit} onPick={setPin} />
          <p className='text-muted-foreground text-xs'>
            {pin
              ? `Pin at ${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}. Put it on the café, not the street.`
              : 'Click the map on the café, or use your location while you are in the café.'}
          </p>
          {message && <p className='text-destructive text-sm'>{message}</p>}
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='location-radius'>Guests can order from within</Label>
              <NativeSelect
                id='location-radius'
                value={String(location.radius_m)}
                disabled={off}
                onChange={(e) =>
                  setLocation((prev) => ({
                    ...prev,
                    radius_m: Number(e.target.value) as TableQrLocation['radius_m']
                  }))
                }
              >
                {LOCATION_RADII.map((m) => (
                  <NativeSelectOption key={m} value={String(m)}>
                    {m < 1000 ? `${m} m` : '1 km'}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <p className='text-muted-foreground text-xs'>
                Phones indoors are often 50–200 m out; 300 m suits most cafés.
              </p>
            </div>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='location-unsure'>When a phone’s location is unknown or vague</Label>
              <NativeSelect
                id='location-unsure'
                value={location.unsure}
                disabled={off}
                onChange={(e) =>
                  setLocation((prev) => ({
                    ...prev,
                    unsure: e.target.value as TableQrLocation['unsure']
                  }))
                }
              >
                <NativeSelectOption value='staff'>
                  Staff decide (it is never accepted automatically)
                </NativeSelectOption>
                <NativeSelectOption value='refuse'>Refuse the order</NativeSelectOption>
              </NativeSelect>
            </div>
          </div>
          {pin && (
            <div className='flex flex-wrap items-center gap-3'>
              <Button
                type='button'
                variant='outline'
                disabled={!!busy}
                onClick={() => void tryHere()}
              >
                {busy === 'test' ? 'Checking…' : 'Test from here'}
              </Button>
              {test && <p className='text-sm'>{test}</p>}
            </div>
          )}
          {canEdit && (
            <div>
              <Button
                disabled={saving || (location.enabled && !pin)}
                onClick={() => onSave([{ type: 'location', location }])}
              >
                Save location check
              </Button>
              {location.enabled && !pin && (
                <p className='text-muted-foreground mt-1 text-xs'>
                  Place the pin before switching it on.
                </p>
              )}
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
