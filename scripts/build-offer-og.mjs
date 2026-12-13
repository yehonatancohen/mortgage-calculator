/**
 * Pre-renders everything /s/offer.png needs into src/server/offer-og-atlas.json: the static
 * background, the digits and the few phrases that change. The Worker then only pastes them together
 * (src/server/offerOg.ts). Why not render the image in the Worker: resvg-js is a native Node module,
 * and drawing text on request would take far more CPU than a Worker is sure to have.
 * Run `npm run build:offer-og` after changing the layout, the brand or the logo, and commit the result.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as fontkit from 'fontkit';
import { Resvg } from '@resvg/resvg-js';
import { decompress } from 'wawoff2';
import { SITE } from '../src/config/site.ts';

const FONTS = 'node_modules/@fontsource/heebo/files/heebo-';
const load = async (f) => Buffer.from(await decompress(fs.readFileSync(`${FONTS}${f}-normal.woff2`)));
const fontBuffers = await Promise.all(['hebrew-700', 'latin-700', 'hebrew-400', 'latin-400'].map(load));
// ₪ lives in the Hebrew subset, digits and punctuation in the Latin one.
const metrics = Object.fromEntries([700, 400].map((w) => [w, ['hebrew', 'latin'].map((s) => fontkit.openSync(`${FONTS}${s}-${w}-normal.woff2`))]));
const font = { fontBuffers, loadSystemFonts: false, defaultFontFamily: 'Heebo' };

/** The layout is written for 1200x630 and drawn at this scale: fewer pixels means less CPU in the Worker
 * (its free plan allows 10ms a request), and 960x504 still gets the large preview card. */
const SCALE = 0.8;
const INK = '#171f25', MUTED = '#4a545a', BG = '#f3f6f8', ACCENT = '#005971', CARD = '#ffffff';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const text = (s, x, y, size, { weight = 700, fill = INK, rtl = true, anchor = rtl ? 'end' : 'start' } = {}) =>
  `<text x="${x}" y="${y}" font-family="Heebo" font-weight="${weight}" font-size="${size}" text-anchor="${anchor}"${rtl ? ' direction="rtl"' : ''} fill="${fill}">${esc(s)}</text>`;
const render = (w, h, body, scale = 1) => {
  const r = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w} ${h}">${body}</svg>`, { font }).render();
  return { w: r.width, h: r.height, px: r.pixels };
};

const logo = `data:image/png;base64,${fs.readFileSync('public/logo-icon.png').toString('base64')}`;
const card = (x) => `<rect x="${x}" y="124" width="490" height="276" rx="16" fill="${CARD}" stroke="#d3dade"/>`;
const bg = render(1200, 630, `
  <rect width="1200" height="630" fill="${BG}"/><rect width="1200" height="8" fill="${ACCENT}"/>
  <image x="1030" y="36" width="70" height="62" href="${logo}"/>
  ${text(SITE.brand, 1012, 84, 34)}
  ${text('השוואת הצעות משכנתא', 100, 84, 30, { weight: 400, fill: MUTED, anchor: 'start' }).replace(' direction="rtl"', '')}
  ${card(610)}${card(100)}
  ${text('החזר ראשון', 1072, 228, 26, { weight: 400, fill: MUTED })}${text('סך התשלומים', 1072, 334, 26, { weight: 400, fill: MUTED })}
  ${text('החזר ראשון', 562, 228, 26, { weight: 400, fill: MUTED })}${text('סך התשלומים', 562, 334, 26, { weight: 400, fill: MUTED })}
  <rect x="100" y="424" width="1000" height="100" rx="16" fill="${ACCENT}"/>
  ${text('המידע כללי ואינו ייעוץ משכנתאות', 1100, 576, 24, { weight: 400, fill: MUTED })}
  ${text(SITE.domain, 100, 576, 24, { weight: 400, fill: MUTED, rtl: false })}`, SCALE);

/** Sprites are drawn on the colour they will sit on, so pasting needs no blending. */
const sprites = {};
const add = (name, w, size, back, draw) => {
  // Digits sit right under a label, so their box is tight; Hebrew phrases need room for ל and ן.
  const tight = name.includes(':');
  const h = Math.ceil(size * (tight ? 1.05 : 1.4)), base = Math.round(size * (tight ? 0.82 : 1.05));
  sprites[name] = { ...render(w, h, `<rect width="${w}" height="${h}" fill="${back}"/>${draw(base)}`), base };
};
const advance = (s, size, weight) => {
  let total = 0;
  for (const ch of s) {
    const f = metrics[weight].find((m) => m.hasGlyphForCodePoint(ch.codePointAt(0)));
    if (!f) throw new Error(`no glyph for ${ch}`);
    total += (f.glyphForCodePoint(ch.codePointAt(0)).advanceWidth / f.unitsPerEm) * size;
  }
  return total;
};
const digits = (set, chars, fullSize, fill, back, weight = 700) => {
  const size = fullSize * SCALE;
  for (const ch of chars) add(`${set}:${ch}`, Math.round(advance(ch, size, weight)), size, back, (y) => text(ch, 0, y, size, { weight, fill, rtl: false }));
};
const phrase = (name, s, fullSize, fill, back, weight = 700) => {
  const size = fullSize * SCALE;
  const w = Math.ceil(advance(s, size, weight)) + 6;
  add(name, w, size, back, (y) => text(s, w - 2, y, size, { weight, fill }));
};
digits('first', '0123456789,₪', 60, INK, CARD);
digits('total', '0123456789,₪', 44, INK, CARD);
digits('gap', '0123456789,₪', 46, '#ffffff', ACCENT);
digits('infl', '0123456789.%', 24, MUTED, BG, 400);
phrase('titleA', 'הצעה א', 34, INK, CARD);
phrase('titleB', 'הצעה ב', 34, INK, CARD);
phrase('titleMine', 'ההצעה', 34, INK, CARD);
phrase('titleAvg', 'ממוצע בנק ישראל', 34, INK, CARD);
phrase('inflLabel', 'הנחת אינפלציה שנתית', 24, MUTED, BG, 400);
const band = (name, s) => phrase(name, s, 42, '#ffffff', ACCENT);
band('aCheaper', 'הצעה א זולה יותר ב־');
band('bCheaper', 'הצעה ב זולה יותר ב־');
band('mineCheaper', 'ההצעה זולה מהממוצע ב־');
band('mineDearer', 'ההצעה יקרה מהממוצע ב־');
band('suffix', 'בסך התשלומים');
band('same', 'אותו סך תשלומים בשתי ההצעות');
band('sameAvg', 'ההצעה בדיוק בממוצע');
band('diffAmount', 'סכומי ההלוואה שונים');

// One shared palette of at most 256 colours (anti-aliasing shades get rounded until they fit).
const images = [bg, ...Object.values(sprites)];
let palette, bits;
for (bits = 8; bits >= 3; bits--) {
  palette = new Map();
  const step = 2 ** (8 - bits);
  const q = (v) => Math.min(255, Math.round(v / step) * step);
  for (const im of images) {
    im.idx = new Uint8Array(im.w * im.h);
    for (let i = 0; i < im.idx.length; i++) {
      const key = (q(im.px[i * 4]) << 16) | (q(im.px[i * 4 + 1]) << 8) | q(im.px[i * 4 + 2]);
      if (!palette.has(key)) palette.set(key, palette.size);
      im.idx[i] = palette.get(key);
    }
  }
  if (palette.size <= 256) break;
}
if (palette.size > 256) throw new Error('too many colours');

// Background rows are stored as PNG rows: a filter byte (0), then the pixels.
const rows = new Uint8Array((bg.w + 1) * bg.h);
for (let y = 0; y < bg.h; y++) rows.set(bg.idx.subarray(y * bg.w, (y + 1) * bg.w), y * (bg.w + 1) + 1);
bg.idx = rows;

const index = {};
let offset = bg.idx.length;
for (const [name, s] of Object.entries(sprites)) {
  index[name] = [s.w, s.h, s.base, offset];
  offset += s.idx.length;
}
const data = zlib.deflateSync(Buffer.concat(images.map((im) => im.idx)), { level: 9 }).toString('base64');
const out = {
  $comment: 'Generated by scripts/build-offer-og.mjs. Do not edit.',
  width: bg.w,
  height: bg.h,
  scale: SCALE,
  palette: Buffer.from([...palette.keys()].flatMap((k) => [k >> 16, (k >> 8) & 255, k & 255])).toString('base64'),
  sprites: index,
  data,
};
fs.writeFileSync('src/server/offer-og-atlas.json', JSON.stringify(out) + '\n');
console.log(`offer-og-atlas.json: ${palette.size} colours (${bits} bits), ${(JSON.stringify(out).length / 1024).toFixed(0)}KB`);
