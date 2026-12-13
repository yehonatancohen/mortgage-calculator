/**
 * The preview image of a shared offer comparison (/s/offer.png): pastes pre-rendered digits and
 * phrases (offer-og-atlas.json, made by scripts/build-offer-og.mjs) on a pre-rendered background and
 * writes an 8-bit palette PNG. No font or image library runs in the Worker.
 */
import atlas from './offer-og-atlas.json';
import { formatILS, type OfferState } from '../../lib/mortgage';
import type { OfferSummary } from '../ui/offerView';

const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const pipe = async (bytes: Uint8Array, t: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(t as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).arrayBuffer());

let pixels: Promise<Uint8Array> | null = null;
const loadPixels = () => (pixels ??= pipe(fromBase64(atlas.data), new DecompressionStream('deflate')));

type Sprite = [w: number, h: number, base: number, offset: number];
const sprites = atlas.sprites as unknown as Record<string, Sprite>;
const W = atlas.width, H = atlas.height, S = atlas.scale;
const STRIDE = W + 1; // a PNG row: filter byte, then one palette index per pixel

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let c = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ out[i]!) & 0xff]! ^ (c >>> 8);
  view.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
  return out;
}

export async function offerImage(s: OfferState, v: OfferSummary): Promise<Uint8Array> {
  const src = await loadPixels();
  const img = src.slice(0, STRIDE * H);

  /** Pastes a sprite with its right edge at x and its text baseline at y (pixels); returns the new x. */
  const put = (name: string, x: number, y: number): number => {
    const [w, h, base, offset] = sprites[name]!;
    const left = Math.round(x - w), top = Math.round(y) - base;
    for (let row = 0; row < h; row++) img.set(src.subarray(offset + row * w, offset + (row + 1) * w), (top + row) * STRIDE + 1 + left);
    return left;
  };
  const widthOf = (names: string[]) => names.reduce((n, k) => n + sprites[k]![0], 0);
  const glyphs = (set: string, t: string) => [...t].map((ch) => `${set}:${ch}`);
  /** Numbers read left to right, so they are laid from their last digit when going right to left. */
  const number = (set: string, t: string, x: number, y: number) => glyphs(set, t).reverse().reduce((at, g) => put(g, at, y), x);

  const money = (n: number) => formatILS(Math.round(n));
  const cols = [
    { x: 1072 * S, title: s.market ? 'titleMine' : 'titleA', r: v.a },
    { x: 562 * S, title: s.market ? 'titleAvg' : 'titleB', r: v.b },
  ];
  for (const c of cols) {
    put(c.title, c.x, 180 * S);
    number('first', money(c.r.firstPayment), c.x, 290 * S);
    number('total', money(c.r.totalPaid), c.x, 380 * S);
  }

  const bandY = 490 * S;
  const fixed = !v.sameAmount ? 'diffAmount' : v.totalGap === 0 ? (s.market ? 'sameAvg' : 'same') : null;
  if (fixed) put(fixed, W / 2 + widthOf([fixed]) / 2, bandY);
  else {
    const lead = v.totalGap > 0 ? (s.market ? 'mineCheaper' : 'aCheaper') : s.market ? 'mineDearer' : 'bCheaper';
    const gap = money(Math.abs(v.totalGap));
    const total = widthOf([lead, ...glyphs('gap', gap), 'suffix']) + 14;
    let x = put(lead, W / 2 + total / 2, bandY);
    x = number('gap', gap, x - 2, bandY);
    put('suffix', x - 12, bandY);
  }
  if (v.a.linkedShare > 0 || v.b.linkedShare > 0) {
    const x = put('inflLabel', 715 * S, 576 * S);
    number('infl', `${s.inflation}%`, x - 6, 576 * S);
  }

  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, W);
  view.setUint32(4, H);
  ihdr.set([8, 3, 0, 0, 0], 8); // 8 bits, palette
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('PLTE', fromBase64(atlas.palette)),
    chunk('IDAT', await pipe(img, new CompressionStream('deflate'))),
    chunk('IEND', new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
