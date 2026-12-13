/**
 * Counts loads of our embedded calculators on other sites, so we know who added one.
 * Sent once per load by src/layouts/EmbedLayout.astro. Stores only the host site's name, the
 * calculator and a daily count (tachles-analytics.embed_daily). Nothing about the visitor: no IP,
 * no IDs, no cookies.
 */
import type { APIRoute } from 'astro';
import { getEnv } from '../../server/env';
import { ipHash, rateLimit, sameOrigin } from '../../server/guard';
import { isTestRequest } from '../../server/testmode';
import { SITE } from '../../config/site';

export const prerender = false;

const CALCS = new Set(['monthly-payment', 'purchase-tax', 'rate-check', 'upfront-costs', 'en-purchase-tax', 'en-rate-check']);
const OWN_HOST = new URL(SITE.url).hostname.replace(/^www\./, '');
const isBotUa = (ua: string) => /bot|crawl|spider|slurp|headless|monitor|pingdom|uptime/i.test(ua);

/** The host page's site name, or '' when it can't be told (hidden referrer, junk). */
function embedHost(referrer: unknown): string {
  if (typeof referrer !== 'string' || !referrer) return '';
  try {
    const u = new URL(referrer);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.hostname.toLowerCase().replace(/^www\./, '').slice(0, 120);
  } catch {
    return '';
  }
}

export const POST: APIRoute = async ({ request }) => {
  const done = new Response(null, { status: 204 });
  const env = getEnv();
  if (!env.ANALYTICS || !sameOrigin(request)) return done;
  if (isBotUa(request.headers.get('user-agent') ?? '')) return done;
  if (await isTestRequest(env, request)) return done;

  let body: { calc?: unknown; referrer?: unknown } | null = null;
  try {
    const text = await request.text();
    if (text.length > 2048) return done;
    body = JSON.parse(text);
  } catch {
    return done;
  }
  const calc = typeof body?.calc === 'string' ? body.calc : '';
  if (!CALCS.has(calc)) return done;
  const host = embedHost(body?.referrer);
  // Our own previews (/calculators/embed/) and local testing aren't someone else's site.
  if (host === OWN_HOST || host.endsWith('.' + OWN_HOST) || host === 'localhost' || host === '127.0.0.1') return done;

  // A reload loop on one page shouldn't inflate the count much.
  if (!(await rateLimit(env, `embed:ip:${await ipHash(env, request)}`, 30, 3600))) return done;

  const day = new Date().toISOString().slice(0, 10);
  await env.ANALYTICS.prepare(
    `INSERT INTO embed_daily (day, host, calc, views) VALUES (?1, ?2, ?3, 1)
     ON CONFLICT (day, host, calc) DO UPDATE SET views = views + 1`,
  )
    .bind(day, host, calc)
    .run();
  return done;
};
