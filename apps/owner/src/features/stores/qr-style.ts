'use client';

import { useMemo } from 'react';
import { useStored } from './card-style';

const DOTS = ['square', 'rounded', 'extra-rounded', 'dots', 'classy', 'classy-rounded'] as const;
const EYES = ['square', 'extra-rounded', 'dot'] as const;
const PUPILS = ['square', 'dot'] as const;

export type QrStyle = {
  dots: (typeof DOTS)[number];
  eye: (typeof EYES)[number];
  pupil: (typeof PUPILS)[number];
  colour: string;
  eyeColour: string;
  /** A second dot colour for a gradient, or '' for one flat colour. */
  fade: string;
};

export const PLAIN_QR: QrStyle = { dots: 'square', eye: 'square', pupil: 'square', colour: '#000000', eyeColour: '#000000', fade: '' };

export const QR_PRESETS: { id: string; name: string; style: QrStyle }[] = [
  { id: 'plain', name: 'Plain', style: PLAIN_QR },
  { id: 'soft', name: 'Soft', style: { ...PLAIN_QR, dots: 'rounded', eye: 'extra-rounded', pupil: 'dot', colour: '#111827', eyeColour: '#111827' } },
  { id: 'dotted', name: 'Dotted', style: { ...PLAIN_QR, dots: 'dots', eye: 'dot', pupil: 'dot', colour: '#14532d', eyeColour: '#14532d' } },
  { id: 'classy', name: 'Classy', style: { ...PLAIN_QR, dots: 'classy-rounded', eye: 'extra-rounded', colour: '#431407', eyeColour: '#9a3412' } },
  { id: 'sunset', name: 'Sunset', style: { ...PLAIN_QR, dots: 'extra-rounded', eye: 'extra-rounded', pupil: 'dot', colour: '#9f1239', eyeColour: '#7c2d12', fade: '#7c2d12' } },
  { id: 'ocean', name: 'Ocean', style: { ...PLAIN_QR, dots: 'classy', eye: 'extra-rounded', pupil: 'dot', colour: '#1e3a8a', eyeColour: '#1e3a8a', fade: '#0f766e' } },
  { id: 'espresso', name: 'Espresso', style: { ...PLAIN_QR, dots: 'classy', eye: 'square', pupil: 'dot', colour: '#3b2418', eyeColour: '#78350f' } },
  { id: 'berry', name: 'Berry', style: { ...PLAIN_QR, dots: 'dots', eye: 'extra-rounded', pupil: 'dot', colour: '#831843', eyeColour: '#4c0519', fade: '#581c87' } },
  { id: 'midnight', name: 'Midnight', style: { ...PLAIN_QR, dots: 'extra-rounded', eye: 'dot', pupil: 'dot', colour: '#0f172a', eyeColour: '#1d4ed8', fade: '#312e81' } }
];

export const DOT_LABELS: Record<QrStyle['dots'], string> = {
  square: 'Squares',
  rounded: 'Rounded',
  'extra-rounded': 'Extra rounded',
  dots: 'Dots',
  classy: 'Classy',
  'classy-rounded': 'Classy rounded'
};
export const EYE_LABELS: Record<QrStyle['eye'], string> = { square: 'Square', 'extra-rounded': 'Rounded', dot: 'Circle' };
export const PUPIL_LABELS: Record<QrStyle['pupil'], string> = { square: 'Square', dot: 'Circle' };

const HEX = /^#[0-9a-f]{6}$/i;

/** Relative luminance; phone cameras need a dark code on the white background. */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const tooLight = (style: QrStyle) =>
  [style.colour, style.eyeColour, style.fade].some((c) => c && 1.05 / (luminance(c) + 0.05) < 4);

function clean(value: unknown): QrStyle {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<QrStyle>;
  const one = <T extends string>(list: readonly T[], x: unknown, fallback: T) => (list.includes(x as T) ? (x as T) : fallback);
  const colour = (x: unknown, fallback: string) => (typeof x === 'string' && HEX.test(x) ? x : fallback);
  return {
    dots: one(DOTS, v.dots, 'square'),
    eye: one(EYES, v.eye, 'square'),
    pupil: one(PUPILS, v.pupil, 'square'),
    colour: colour(v.colour, '#000000'),
    eyeColour: colour(v.eyeColour, '#000000'),
    fade: colour(v.fade, '')
  };
}

/** Kept apart from the card style, so picking another card keeps the code's look. */
export function useQrStyle(storeId: string) {
  const [raw, save] = useStored(`restrovia.table-qr.qr-style.${storeId}`);
  const style = useMemo(() => {
    try {
      return raw ? clean(JSON.parse(raw)) : PLAIN_QR;
    } catch {
      return PLAIN_QR;
    }
  }, [raw]);
  return [style, save as (next: QrStyle) => boolean] as const;
}

async function build(link: string, style: QrStyle, level: 'M' | 'H', px: number, type: 'canvas' | 'svg') {
  // Loaded on demand: the library touches the DOM, so it must stay out of server rendering.
  const { default: QRCodeStyling } = await import('qr-code-styling');
  return new QRCodeStyling({
    type,
    width: px,
    height: px,
    margin: Math.round(px / 32),
    data: link,
    qrOptions: { errorCorrectionLevel: level },
    backgroundOptions: { color: '#ffffff' },
    dotsOptions: {
      type: style.dots,
      color: style.colour,
      gradient: style.fade
        ? {
            type: 'linear',
            rotation: Math.PI / 4,
            colorStops: [
              { offset: 0, color: style.colour },
              { offset: 1, color: style.fade }
            ]
          }
        : undefined
    },
    cornersSquareOptions: { type: style.eye, color: style.eyeColour },
    cornersDotOptions: { type: style.pupil, color: style.eyeColour }
  });
}

async function blobOf(link: string, style: QrStyle, level: 'M' | 'H', px: number, format: 'png' | 'svg') {
  const qr = await build(link, style, level, px, format === 'svg' ? 'svg' : 'canvas');
  const blob = await qr.getRawData(format);
  if (!blob) throw new Error('The QR code could not be drawn.');
  return blob as Blob;
}

/** The styled code as a data URI, for the card on screen and in print. */
export async function qrDataUrl(link: string, style: QrStyle, level: 'M' | 'H', px: number) {
  const blob = await blobOf(link, style, level, px, 'png');
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('The QR code could not be drawn.'));
    reader.readAsDataURL(blob);
  });
}

export const qrFile = (link: string, style: QrStyle, format: 'png' | 'svg') => blobOf(link, style, 'M', 1024, format);
