/** SVG to PNG at build time, with Heebo. Node only: use it from prerendered routes, never at request time. */
import fs from 'node:fs';
import { Resvg, type ResvgRenderOptions } from '@resvg/resvg-js';
import { decompress } from 'wawoff2';

let fonts: Buffer[] | null = null;
async function loadFonts() {
  if (fonts) return fonts;
  const base = 'node_modules/@fontsource/heebo/files/';
  const files = ['hebrew-700', 'latin-700', 'hebrew-400', 'latin-400'].map((f) => `${base}heebo-${f}-normal.woff2`);
  fonts = await Promise.all(files.map(async (f) => Buffer.from(await decompress(fs.readFileSync(f)))));
  return fonts;
}

let logoDataUri: string | null = null;
export function loadLogo() {
  if (logoDataUri) return logoDataUri;
  const buf = fs.readFileSync('public/logo-icon.png');
  logoDataUri = `data:image/png;base64,${buf.toString('base64')}`;
  return logoDataUri;
}

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export async function renderPng(svg: string, width: number): Promise<Response> {
  // fontBuffers is supported at runtime (resvg-js ≥ 2.5) but missing from the published types.
  const opts = { font: { fontBuffers: await loadFonts(), loadSystemFonts: false, defaultFontFamily: 'Heebo' }, fitTo: { mode: 'width', value: width } } as unknown as ResvgRenderOptions;
  return new Response(new Uint8Array(new Resvg(svg, opts).render().asPng()), { headers: { 'content-type': 'image/png' } });
}
