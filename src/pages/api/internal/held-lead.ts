/**
 * POST /api/internal/held-lead: the admin console (admin.tachles-mashkanta.co.il, the tachles-admin
 * Worker) acts on a held lead here, because sending to an advisor needs this Worker's email/webhook
 * setup (notify.ts + RESEND_API_KEY). The console calls it through a Cloudflare service binding.
 *
 * Auth: `Authorization: Bearer <INTERNAL_API_KEY>`, the same secret set on both Workers. Fails closed
 * when the secret is unset. Body: { id, action: 'deliver' | 'nurture', advisorId?: string | 'auto' }.
 */
import type { APIRoute } from 'astro';
import { safeEqual, sha256Hex } from '../../../server/crypto';
import { getEnv } from '../../../server/env';
import { deliverHeldLead, logEvent } from '../../../server/leads';

export const prerender = false;

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ request, url }) => {
  const env = getEnv();
  const key = env.INTERNAL_API_KEY?.trim();
  const header = request.headers.get('authorization') ?? '';
  if (!key || !header.startsWith('Bearer ')) return reply({ ok: false, reason: 'unauthorized' }, 401);
  const [a, b] = await Promise.all([sha256Hex(header.slice(7)), sha256Hex(key)]);
  if (!safeEqual(a, b)) return reply({ ok: false, reason: 'unauthorized' }, 401);

  let body: { id?: unknown; action?: unknown; advisorId?: unknown };
  try {
    body = await request.json();
  } catch {
    return reply({ ok: false, reason: 'bad_request' }, 400);
  }
  const id = typeof body.id === 'string' ? body.id : '';
  const advisorId = typeof body.advisorId === 'string' && body.advisorId ? body.advisorId : 'auto';
  if (!id) return reply({ ok: false, reason: 'bad_request' }, 400);

  if (body.action === 'deliver') {
    const origin = env.PUBLIC_ORIGIN ?? url.origin;
    return reply(await deliverHeldLead(env, origin, id, advisorId));
  }
  if (body.action === 'nurture') {
    const r = await env.DB.prepare(`UPDATE leads SET status = 'nurture', tier = 'C' WHERE id = ?1 AND status = 'held' AND is_test = 0`)
      .bind(id)
      .run();
    if (!r.meta.changes) return reply({ ok: false, reason: 'not_found' });
    await logEvent(env, id, 'tier_changed', { to: 'C', by: 'admin' });
    return reply({ ok: true });
  }
  return reply({ ok: false, reason: 'bad_request' }, 400);
};
