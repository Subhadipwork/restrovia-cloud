'use client';

import { renderToStaticMarkup } from 'react-dom/server';
import { CardView, type CardStyle, type CardText } from './card-style';

export type CardSize = { id: string; name: string; hint: string; w: number; h: number };

/** Paper sizes in millimetres, portrait. The card stretches to fill each one. */
export const CARD_SIZES: CardSize[] = [
  { id: 'tent', name: 'Table tent', hint: '100 × 166 mm', w: 100, h: 166 },
  { id: 'a6', name: 'A6', hint: '105 × 148 mm', w: 105, h: 148 },
  { id: '4x6', name: '4 × 6 in', hint: 'Photo print', w: 101.6, h: 152.4 },
  { id: '5x7', name: '5 × 7 in', hint: 'Photo print', w: 127, h: 177.8 },
  { id: 'a5', name: 'A5', hint: '148 × 210 mm', w: 148, h: 210 },
  { id: 'a4', name: 'A4 poster', hint: '210 × 297 mm', w: 210, h: 297 },
  { id: 'mini', name: 'Small sticker', hint: '60 × 100 mm', w: 60, h: 100 }
];

export const sizeOf = (id: string) => CARD_SIZES.find((s) => s.id === id) ?? CARD_SIZES[0];

const A4 = { w: 210, h: 297, margin: 6, gap: 4 };

/**
 * How cards of this size sit on an A4 sheet. Cards may shrink a little (never below 90%) so,
 * for example, four A6 cards share one sheet; `count` is 1 when the size needs its own page.
 */
export function sheetFit(size: CardSize) {
  const roomW = A4.w - 2 * A4.margin;
  const roomH = A4.h - 2 * A4.margin;
  let across = Math.max(1, Math.round(roomW / size.w));
  let scale = Math.min(1, (roomW - (across - 1) * A4.gap) / (across * size.w));
  if (scale < 0.9 && across > 1) {
    across -= 1;
    scale = Math.min(1, (roomW - (across - 1) * A4.gap) / (across * size.w));
  }
  const down = Math.max(1, Math.floor((roomH + A4.gap) / (size.h * scale + A4.gap)));
  return { across, down, scale, count: across * down };
}

const cardHtml = (style: CardStyle, text: CardText, size: CardSize) =>
  renderToStaticMarkup(<CardView style={style} text={text} aspect={size.w / size.h} />);

/** Opens the cards in a new window at the chosen size and starts printing (or Save as PDF). */
export function printCards(
  cards: { style: CardStyle; text: CardText }[],
  size: CardSize,
  layout: 'sheet' | 'page'
): boolean {
  const win = window.open('', '_blank');
  if (!win) return false;
  const fit = sheetFit(size);
  const onePerPage = layout === 'page' || fit.count === 1;
  const w = onePerPage ? size.w : size.w * fit.scale;
  const body = cards
    .map(({ style, text }) => `<div class="card">${cardHtml(style, text, size)}</div>`)
    .join('');
  const css = onePerPage
    ? `@page { size: ${size.w}mm ${size.h}mm; margin: 0; }
       .card { width: ${size.w}mm; height: ${size.h}mm; overflow: hidden; break-after: page; }
       .card:last-child { break-after: auto; }`
    : `@page { size: A4; margin: ${A4.margin}mm; }
       .sheet { display: grid; grid-template-columns: repeat(${fit.across}, ${w}mm); gap: ${A4.gap}mm; justify-content: center; }
       .card { width: ${w}mm; break-inside: avoid; outline: 0.2mm dashed #bbb; outline-offset: 1mm; }`;
  win.document.write(`<!doctype html><html><head><title>Table QR cards · ${size.name}</title><style>
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; box-sizing: border-box; }
    body { margin: 0; }
    .card { font-size: ${w / 16}mm; }
    ${css}
  </style></head><body>${onePerPage ? body : `<div class="sheet">${body}</div>`}</body></html>`);
  win.document.close();
  win.addEventListener('load', () => win.print());
  return true;
}

/** Pixels across for a print at 300 dpi. */
export const printPx = (size: CardSize) => Math.round((size.w / 25.4) * 300);

/** Images must be inline for the card to be drawn into a picture. */
export async function inlineImage(src: string): Promise<string> {
  if (!src || src.startsWith('data:')) return src;
  try {
    const blob = await (await fetch(src)).blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}

/** Draws one card at print resolution and returns it as a PNG. */
export async function cardPng(style: CardStyle, text: CardText, size: CardSize): Promise<Blob> {
  const width = printPx(size);
  const height = Math.round((width * size.h) / size.w);
  const html = renderToStaticMarkup(
    <div style={{ width, height, fontSize: width / 16, overflow: 'hidden' }}>
      <CardView style={style} text={text} aspect={size.w / size.h} />
    </div>
  );
  const node = new DOMParser().parseFromString(html, 'text/html').body.firstElementChild;
  if (!node) throw new Error('The card could not be drawn.');
  const xhtml = new XMLSerializer().serializeToString(node);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${xhtml}</foreignObject></svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The card could not be drawn.');
  ctx.drawImage(image, 0, 0, width, height);
  return new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('The card could not be drawn.'))),
        'image/png'
      );
    } catch {
      reject(new Error('This browser cannot save cards as pictures. Use Print → Save as PDF instead.'));
    }
  });
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const fileSafe = (text: string) =>
  text.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'table';
