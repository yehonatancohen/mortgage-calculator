/**
 * POST /api/scan/: body = the raw file (a photo or PDF of the mortgage report), at most 8MB.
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
import { SCAN_MAX_BYTES, scanReport, sniffMime } from '../../server/scan';

export const prerender = false;

const GLOBAL_DAILY = 300;

export const POST: APIRoute = async ({ request }) => {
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
  if (!(await rateLimit(env, `scan:global:${day}`, GLOBAL_DAILY, 86_400))) {
    return json({ ok: false, reason: 'busy' }, 429);
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length === 0) return json({ ok: false, reason: 'empty' }, 400);
  if (bytes.length > SCAN_MAX_BYTES) return json({ ok: false, reason: 'too_large' }, 413);
  const mime = sniffMime(bytes);
  if (!mime) return json({ ok: false, reason: 'bad_type' }, 415);

  const result = await scanReport(env, bytes, mime);
  if (typeof result === 'string') return json({ ok: false, reason: result === 'not_configured' ? 'unavailable' : 'failed' }, 502);
  if (!result.recognized) return json({ ok: false, reason: 'not_recognized' });
  return json({ ok: true, result });
};
