/**
 * GET /s/offer/?a=…&b=…&i=…: the link people share from the offer comparison.
 * WhatsApp and Facebook never see a URL's #hash, so the calculator's own address always previews the
 * same generic card. This page carries the numbers in the query instead: link scrapers read its
 * og: tags (title, text and image with the real figures), people are sent straight on to the calculator.
 * The numbers are used to answer the request and are not stored. The referrer policy keeps them out of
 * document.referrer on the calculator, which analytics tools send.
 *
 * Not built on Base.astro on purpose: og:url must be this exact URL, or Facebook would re-scrape the
 * generic calculator page instead.
 */
import type { APIRoute } from 'astro';
import { encodeOffers, offerQuery, offersFromQuery } from '../../../lib/mortgage';
import { offerAverages } from '../../../lib/data';
import { SITE } from '../../config/site';
import { offerPreview, summarizeOffers, withAverage } from '../../ui/offerView';

export const prerender = false;

const CALC = '/calculators/offer-compare/';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export const GET: APIRoute = ({ url }) => {
  const parsed = offersFromQuery(url.searchParams);
  if (!parsed) return new Response(null, { status: 302, headers: { location: CALC } });
  const state = withAverage(parsed, offerAverages);
  const { title, description } = offerPreview(state, summarizeOffers(state));
  const query = offerQuery(parsed); // rebuilt from the validated state, never echoed from the request
  const self = `${SITE.url}/s/offer/?${query}`;
  const image = `${SITE.url}/s/offer.png?${query}`;

  // Campaign tags survive the hop, so visits from shared links can be told apart.
  const utm = new URLSearchParams();
  for (const [k, v] of url.searchParams) if (/^utm_[a-z]+$/.test(k)) utm.set(k, v.slice(0, 120));
  if (!utm.has('utm_source')) utm.set('utm_source', 'share');
  if (!utm.has('utm_medium')) utm.set('utm_medium', 'offer-link');
  const target = `${CALC}?${utm}#${encodeOffers(parsed)}`;

  const html = `<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | ${esc(SITE.brand)}</title>
<meta name="robots" content="noindex, follow">
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="website"><meta property="og:locale" content="he_IL"><meta property="og:site_name" content="${esc(SITE.brand)}">
<meta property="og:url" content="${esc(self)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${esc(image)}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="960"><meta property="og:image:height" content="504"><meta property="og:image:alt" content="${esc(title)}">
<meta name="twitter:card" content="summary_large_image">
<script>location.replace(${JSON.stringify(target).replace(/</g, '\\u003c')})</script>
</head><body style="font:16px/1.6 system-ui,sans-serif;max-width:36rem;margin:15vh auto;padding:0 16px">
<h1 style="font-size:1.5rem">${esc(title)}</h1><p>${esc(description)}</p><p><a href="${esc(target)}">פתיחת ההשוואה במחשבון</a></p>
</body></html>`;
  return new Response(html, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin' },
  });
};
