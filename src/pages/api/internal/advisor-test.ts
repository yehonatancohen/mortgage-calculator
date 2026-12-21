/**
 * POST /api/internal/advisor-test: the admin console's advisors page (tachles-admin, through the
 * SITE service binding) sends an advisor a sample lead email, so a new advisor can confirm email
 * arrives before the first real lead. Nothing is stored and it never counts toward the quota.
 *
 * Auth: `Authorization: Bearer <INTERNAL_API_KEY>`, as in held-lead.ts. Body: { advisorId }.
 */
import type { APIRoute } from 'astro';
import { safeEqual, sha256Hex } from '../../../server/crypto';
import { getEnv } from '../../../server/env';
import { sendAdvisorTestEmail } from '../../../server/notify';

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

  let body: { advisorId?: unknown };
  try {
    body = await request.json();
  } catch {
    return reply({ ok: false, reason: 'bad_request' }, 400);
  }
  const advisorId = typeof body.advisorId === 'string' ? body.advisorId : '';
  if (!advisorId) return reply({ ok: false, reason: 'bad_request' }, 400);

  const advisor = await env.DB.prepare(`SELECT name, email FROM advisors WHERE id = ?1`).bind(advisorId).first<{ name: string; email: string | null }>();
  if (!advisor?.email?.trim()) return reply({ ok: false, reason: 'no_email' });
  const r = await sendAdvisorTestEmail(env, advisor.email.trim(), env.PUBLIC_ORIGIN ?? url.origin);
  return reply(r.email ? { ok: true, advisorName: advisor.name } : { ok: false, reason: 'notify_failed', detail: r.reason });
};
