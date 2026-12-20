'use client';

import 'leaflet/dist/leaflet.css';
import type { Circle, LeafletMouseEvent, Map as LeafletMap, Marker } from 'leaflet';
import { useEffect, useRef, useState } from 'react';

export type LatLng = { lat: number; lng: number };

const INDIA: LatLng = { lat: 22.5, lng: 79 };
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

/** Kept to 6 decimals (about 10 cm), as the POS stores it. */
export const round6 = (p: LatLng): LatLng => ({
  lat: Math.round(p.lat * 1e6) / 1e6,
  lng: Math.round(p.lng * 1e6) / 1e6
});

/** The best OpenStreetMap match in India for a typed address. */
export async function searchPlace(q: string): Promise<LatLng | null> {
  const qs = new URLSearchParams({ format: 'jsonv2', q, countrycodes: 'in', limit: '1' });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${qs}`);
  if (!res.ok) return null;
  const [hit] = (await res.json()) as { lat: string; lon: string }[];
  return hit ? { lat: Number(hit.lat), lng: Number(hit.lon) } : null;
}

/**
 * OpenStreetMap with the café's pin and the circle guests must order from. Click the map or drag
 * the pin to move it.
 */
export function LocationMap({
  value,
  radius,
  readOnly,
  onPick
}: {
  value: LatLng | null;
  radius: number;
  readOnly: boolean;
  onPick: (p: LatLng) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const pin = useRef<Marker | null>(null);
  const circle = useRef<Circle | null>(null);
  const pick = useRef(onPick);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    pick.current = onPick;
  });

  useEffect(() => {
    const run = { cancelled: false };
    let observer: ResizeObserver | undefined;
    void import('leaflet').then((L) => {
      if (run.cancelled || !el.current) return;
      const m = L.map(el.current, { center: [INDIA.lat, INDIA.lng], zoom: 4 });
      L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(m);
      const icon = L.divIcon({
        className: '',
        html: '<div class="bg-primary size-5 rounded-full border-[3px] border-white shadow-md"></div>',
        iconSize: [20, 20],
        iconAnchor: [10, 10]
      });
      const marker = L.marker([INDIA.lat, INDIA.lng], {
        icon,
        draggable: !readOnly,
        keyboard: false
      });
      circle.current = L.circle([INDIA.lat, INDIA.lng], {
        radius: 300,
        weight: 2,
        opacity: 1,
        fillOpacity: 1,
        interactive: false,
        className: 'stroke-primary fill-primary/15'
      });
      if (!readOnly) {
        m.on('click', (e: LeafletMouseEvent) => pick.current(e.latlng));
        marker.on('dragend', () => pick.current(marker.getLatLng()));
      }
      observer = new ResizeObserver(() => m.invalidateSize());
      observer.observe(el.current);
      map.current = m;
      pin.current = marker;
      setReady(true);
    });
    return () => {
      run.cancelled = true;
      observer?.disconnect();
      map.current?.remove();
      map.current = null;
      pin.current = null;
      circle.current = null;
      setReady(false);
    };
  }, [readOnly]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !pin.current || !circle.current) return;
    if (!value) {
      pin.current.remove();
      circle.current.remove();
      return;
    }
    pin.current.setLatLng([value.lat, value.lng]).addTo(m);
    circle.current.setLatLng([value.lat, value.lng]).setRadius(radius).addTo(m);
    if (!m.getBounds().contains(circle.current.getBounds())) {
      m.fitBounds(circle.current.getBounds(), { padding: [24, 24] });
    }
  }, [ready, value, radius]);

  return (
    <div
      ref={el}
      className='location-map bg-muted relative z-0 h-64 w-full overflow-hidden rounded-lg border'
    />
  );
}
