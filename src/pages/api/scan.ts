/**
 * POST /api/scan/ (a report) or /api/scan/?kind=offer (a bank's offer, for the offer comparison): body = the raw file (a photo or PDF of the mortgage report), at most 8MB.
 * Returns { ok: true, result } with numbers only, or { ok: false, reason }.
 *
 * Spend and abuse limits (each scan is a paid Gemini call, roughly $0.002):
 * - per visitor IP: 3 an hour and 10 a day;
 * - for the whole site: GLOBAL_DAILY scans a day. This is the real spend ceiling, since IPs rotate.
 * The file and the answer are never stored or logged (see src/server/scan.ts).
 */
import type { APIRoute } from 'astro';
import { getEnv } from '../../server/env';
import { ipHash, json, rateLimit, sameOrigin } from '../../server/guard';
import { pdfPageCount, SCAN_MAX_BYTES, SCAN_MAX_PDF_BYTES, SCAN_MAX_PDF_PAGES, scanOffer, scanReport, sniffMime } from '../../server/scan';

export const prerender = false;

const GLOBAL_DAILY = 300;

export const POST: APIRoute = async ({ request, url }) => {
  const env = getEnv();
  if (!sameOrigin(request)) return json({ ok: false, reason: 'forbidden' }, 403);
  if (!env.GEMINI_API_KEY) return json({ ok: false, reason: 'unavailable' }, 503);

  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > SCAN_MAX_BYTES) return json({ ok: false, reason: 'too_large' }, 413);

  const ip = await ipHash(env, request);
  const day = new Date().toISOString().slice(0, 10);
  if (!(await rateLimit(env, `scan:ip:h:${ip}`, 3, 3600)) || !(await rateLimit(env, `scan:ip:d:${ip}`, 10, 86_400))) {
    return json({ ok: false, reason: 'rate_limited' }, 429);
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length === 0) return json({ ok: false, reason: 'empty' }, 400);
  if (bytes.length > SCAN_MAX_BYTES) return json({ ok: false, reason: 'too_large' }, 413);
  const mime = sniffMime(bytes);
  if (!mime) return json({ ok: false, reason: 'bad_type' }, 415);
  // A balance report is a page or two. Big/long PDFs cost more per scan (~560 tokens a page).
  if (mime === 'application/pdf' && (bytes.length > SCAN_MAX_PDF_BYTES || pdfPageCount(bytes) > SCAN_MAX_PDF_PAGES)) {
    return json({ ok: false, reason: 'too_large' }, 413);
  }

  // Counted only now, for files that will really reach Gemini: junk uploads can't use up the day.
  if (!(await rateLimit(env, `scan:global:${day}`, GLOBAL_DAILY, 86_400))) {
    return json({ ok: false, reason: 'busy' }, 429);
  }

  const result = await (url.searchParams.get('kind') === 'offer' ? scanOffer : scanReport)(env, bytes, mime);
  if (typeof result === 'string') return json({ ok: false, reason: result === 'not_configured' ? 'unavailable' : 'failed' }, 502);
  if (!result.recognized) return json({ ok: false, reason: 'not_recognized' });
  return json({ ok: true, result });
};
