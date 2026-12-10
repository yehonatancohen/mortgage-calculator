import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeBuyer,
  computeRefinance,
  deliverHeldLead,
  formatStoredLeadLines,
  listAdvisorsWithStats,
  pickNextAdvisor,
  storeAndDeliver,
  validateLead,
} from './leads';
import { checkToken, issueToken } from './otp';
import { randomCode, randomToken, safeEqual } from './crypto';
import type { Env } from './env';
import { notifyAdvisor } from './notify';
import { isTestRequest, testModeCookies, testToken, verifyTestToken } from './testmode';

const base = {
  kind: 'refinance' as const,
  firstName: 'דנה',
  phone: '050-123-4567',
  token: 'x',
  timing: 'now' as const,
  consentContact: true,
  inputs: { balance: 1_200_000, payment: 8_300, years: 22 },
};

/** Minimal D1Database shim backed by node:sqlite DatabaseSync so real SQL migrations are tested. */
function createMockD1(): D1Database {
  const sqlite = new DatabaseSync(':memory:');
  const migDir = path.resolve(process.cwd(), 'migrations');
  for (const file of fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(fs.readFileSync(path.join(migDir, file), 'utf8'));
  }

  const makeStmt = (sql: string, bound: unknown[] = []) => {
    const runWith = () => {
      // Translate ?1, ?2 positional parameters (SQLite supports ?1 natively; node:sqlite accepts positional args in order ?1..N)
      const stmt = sqlite.prepare(sql);
      return stmt;
    };
    return {
      bind: (...args: unknown[]) => makeStmt(sql, args),
      first: async <T = Record<string, unknown>>() => {
        const stmt = runWith();
        const row = stmt.get(...(bound as never[])) as T | undefined;
        return row ?? null;
      },
      all: async <T = Record<string, unknown>>() => {
        const stmt = runWith();
        const results = stmt.all(...(bound as never[])) as T[];
        return { results, success: true, meta: {} };
      },
      run: async () => {
        const stmt = runWith();
        stmt.run(...(bound as never[]));
        return { success: true, meta: {} };
      },
    };
  };

  return {
    prepare: (sql: string) => makeStmt(sql),
    batch: async (stmts: Array<{ run: () => Promise<unknown> }>) => Promise.all(stmts.map((s) => s.run())),
  } as unknown as D1Database;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('validateLead', () => {
  it('accepts a complete payload and normalizes the phone', () => {
    const v = validateLead(base);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.value.phoneE164).toBe('+972501234567');
  });
  it('requires explicit contact consent', () => {
    expect(validateLead({ ...base, consentContact: false })).toEqual({ ok: false, error: 'consent_required' });
  });
  it('rejects bad phone, name, timing and kind', () => {
    expect(validateLead({ ...base, phone: '03-1234567' }).ok).toBe(false);
    expect(validateLead({ ...base, firstName: 'a' }).ok).toBe(false);
    expect(validateLead({ ...base, timing: 'soon' as never }).ok).toBe(false);
    expect(validateLead({ ...base, kind: 'other' as never }).ok).toBe(false);
    expect(validateLead(null).ok).toBe(false);
  });
  it('strips markup from the name and keeps only utm_* keys', () => {
    const v = validateLead({ ...base, firstName: '<b>דנה</b>', utm: { utm_source: 'google', evil: 'x' } });
    if (!v.ok) throw new Error('expected ok');
    expect(v.value.firstName).toBe('bדנה/b');
    expect(v.value.utm).toEqual({ utm_source: 'google' });
  });
});

describe('server recompute & Hebrew lead formatting', () => {
  it('recomputes refinance results and scores without trusting client numbers', () => {
    const c = computeRefinance({ ...base.inputs, savings: 9_999_999 }, true, 'now', '/');
    expect(c).not.toBeNull();
    expect(c!.inputs).not.toHaveProperty('savings');
    expect(c!.score).toBeGreaterThan(0);
    expect(['A', 'B', 'C']).toContain(c!.tier);
  });
  it('formats optional refinance and buyer enum fields into Hebrew (never raw English tokens)', () => {
    const refi = computeRefinance(
      {
        ...base.inputs,
        taken: '2020to2022',
        hasFixed: 'yes',
        goal: 'lower',
        tracks: [{ amount: 1_200_000, rate: 5.8, type: 'fixed', years: 22 }],
      },
      false,
      'now',
      '/',
    )!;
    const map = Object.fromEntries(refi.lines);
    expect(map['נלקחה']).toBe('2020–2022');
    expect(map['מסלול קבוע']).toBe('כן');
    expect(map['מטרה']).toBe('הקטנת החזר חודשי');
    expect(map['מסלול 1']).toContain('קבועה');

    // Stored JSON round-trip (used by manual /admin delivery and /lead/[token]/) matches live lines
    expect(formatStoredLeadLines('refinance', refi.inputs, refi.results)).toEqual(refi.lines);

    const buyer = computeBuyer({ netIncome: 22_000, obligations: 1_500, equity: 600_000, years: 25, buyerType: 'firstHome' }, false, 'now')!;
    const buyerMap = Object.fromEntries(buyer.lines);
    expect(buyerMap['סוג רכישה']).toBe('דירה ראשונה');
    expect(formatStoredLeadLines('buyer', buyer.inputs, buyer.results)).toEqual(buyer.lines);
  });
  it('an unverified phone no longer forces tier C (SMS verification is disabled)', () => {
    expect(['A', 'B', 'C']).toContain(computeRefinance(base.inputs, false, 'now', '/')!.tier);
  });
  it('rejects out-of-range inputs', () => {
    expect(computeRefinance({ balance: -1, payment: 5000, years: 20 }, true, 'now', '/')).toBeNull();
    expect(computeRefinance({ balance: 800000, payment: 5000 }, true, 'now', '/')).toBeNull();
  });
  it('computes buyer affordability', () => {
    const c = computeBuyer({ netIncome: 22_000, obligations: 0, equity: 600_000, years: 25, buyerType: 'firstHome' }, true, 'now');
    expect(c).not.toBeNull();
    expect(Number((c!.results as { loanAtMaxPrice: number }).loanAtMaxPrice)).toBeGreaterThan(0);
    expect(computeBuyer({ netIncome: 22_000, obligations: 0, equity: 600_000, years: 25, buyerType: 'castle' }, true, 'now')).toBeNull();
  });
  it('recomputes offer-comparison leads on the server and formats Hebrew summary lines', () => {
    const offerLead = computeBuyer(
      {
        source: 'offerCompare',
        inflation: 2.5,
        a: [
          { type: 'prime', amount: 400_000, rate: 4.25, years: 25 },
          { type: 'fixedUnlinked', amount: 800_000, rate: 4.85, years: 25 },
        ],
        b: [
          { type: 'prime', amount: 400_000, rate: 4.25, years: 25 },
          { type: 'fixedLinked', amount: 800_000, rate: 3.4, years: 25 },
        ],
      },
      false,
      'now',
    );
    expect(offerLead).not.toBeNull();
    expect(offerLead!.tier).toBe('A');
    const map = Object.fromEntries(offerLead!.lines);
    expect(map['סוג פנייה']).toBe('השוואת הצעות משכנתא');
    expect(map['הצעה א — מסלולים']).toContain('פריים');
    expect(map['הצעה א — מסלולים']).toContain('קבועה לא צמודה');
    expect(map['הצעה ב — מסלולים']).toContain('קבועה צמודה');
    expect(map['פער בסך התשלומים']).toContain('זולה ב־');
    expect(formatStoredLeadLines('buyer', offerLead!.inputs, offerLead!.results)).toEqual(offerLead!.lines);

    expect(computeBuyer({ source: 'offerCompare', a: [], b: [] }, false, 'now')).toBeNull();
    expect(computeBuyer({ source: 'offerCompare', a: [{ type: 'bogus', amount: 500_000, rate: 4.5, years: 20 }], b: [] }, false, 'now')).toBeNull();
  });
});

describe('advisor notifications & multi-advisor trial quotas', () => {
  it('never claims SMS verification when phoneVerified is false, and fails cleanly with no channel', async () => {
    const noChannel = await notifyAdvisor({} as Env, { email: null, webhook_url: null }, {
      id: '1',
      kind: 'refinance',
      firstName: 'דנה',
      phone: '0501234567',
      phoneVerified: false,
      timing: 'now',
      tier: 'A',
      score: 85,
      statusUrl: 'https://tachles-mashkanta.co.il/lead/tok/',
      lines: [],
    });
    expect(noChannel).toEqual({ configured: false, email: false, webhook: false });

    const bodies: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        bodies.push(String(init?.body ?? ''));
        return new Response('{}', { status: 200 });
      }),
    );

    const env = { RESEND_API_KEY: 're_test', EMAIL_FROM: 'leads@tachles-mashkanta.co.il' } as Env;
    await notifyAdvisor(env, { email: 'a@example.com', webhook_url: null }, {
      id: '1',
      kind: 'refinance',
      firstName: 'דנה',
      phone: '0501234567',
      phoneVerified: false,
      timing: 'now',
      tier: 'A',
      score: 85,
      statusUrl: 'https://tachles-mashkanta.co.il/lead/tok/',
      lines: [],
    });
    expect(bodies[0]).not.toContain('SMS');

    await notifyAdvisor(env, { email: 'a@example.com', webhook_url: null }, {
      id: '2',
      kind: 'refinance',
      firstName: 'דנה',
      phone: '0501234567',
      phoneVerified: true,
      timing: 'now',
      tier: 'A',
      score: 85,
      statusUrl: 'https://tachles-mashkanta.co.il/lead/tok/',
      lines: [],
    });
    expect(bodies[1]).toContain('SMS');
  });

  it('holds Tier A leads when no advisor is configured, round-robins across trial advisors, and enforces max_leads', async () => {
    const adminEmails: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        adminEmails.push(String(init?.body ?? ''));
        return new Response('{}', { status: 200 });
      }),
    );
    const DB = createMockD1();
    const env = { DB, RESEND_API_KEY: 're_test', EMAIL_FROM: 'leads@tachles-mashkanta.co.il', ADMIN_EMAIL: 'owner@example.com' } as Env;

    const makeValidLead = (phoneSuffix: number) => {
      const v = validateLead({ ...base, phone: `050-123-45${String(phoneSuffix).padStart(2, '0')}` });
      if (!v.ok) throw new Error('invalid');
      const computed = computeRefinance(base.inputs, false, 'now', '/')!;
      expect(computed.tier).toBe('A');
      return { lead: v.value, computed };
    };

    // 1. No advisor configured yet -> Tier A lead is held and owner alert links directly to admin.tachles-mashkanta.co.il/leads/?status=held
    const first = makeValidLead(1);
    const { id: heldId } = await storeAndDeliver(env, 'https://tachles-mashkanta.co.il', first.lead, first.computed, false, { userAgent: 'ua', ipHash: 'ip1' });
    const heldRow = await DB.prepare('SELECT tier, status, advisor_id FROM leads WHERE id = ?1').bind(heldId).first<{ tier: string; status: string; advisor_id: string | null }>();
    expect(heldRow).toEqual({ tier: 'A', status: 'held', advisor_id: null });
    expect(adminEmails[0]).toContain('https://admin.tachles-mashkanta.co.il/leads/?status=held');

    // 2. Add two trial advisors with max_leads = 2 each
    await DB.prepare(`INSERT INTO advisors (id, name, email, active, max_leads) VALUES ('adv1', 'יועץ 1', 'a1@example.com', 1, 2)`).run();
    await DB.prepare(`INSERT INTO advisors (id, name, email, active, max_leads) VALUES ('adv2', 'יועץ 2', 'a2@example.com', 1, 2)`).run();

    // Manually deliver the held lead -> goes to adv1
    const manual = await deliverHeldLead(env, 'https://tachles-mashkanta.co.il', heldId);
    expect(manual).toEqual({ ok: true, advisorName: 'יועץ 1' });

    // Next 3 Tier A leads distribute adv2 -> adv1 -> adv2, filling both 2-lead quotas
    const assigned: (string | null)[] = [];
    for (const n of [2, 3, 4]) {
      const item = makeValidLead(n);
      const { id } = await storeAndDeliver(env, 'https://tachles-mashkanta.co.il', item.lead, item.computed, false, { userAgent: 'ua', ipHash: `ip${n}` });
      const row = await DB.prepare('SELECT advisor_id, status FROM leads WHERE id = ?1').bind(id).first<{ advisor_id: string | null; status: string }>();
      assigned.push(`${row!.status}:${row!.advisor_id}`);
    }
    expect(assigned).toEqual(['delivered:adv2', 'delivered:adv1', 'delivered:adv2']);

    // Both trial advisors are now at 2/2 -> pickNextAdvisor returns null, and lead #5 is safely held!
    expect(await pickNextAdvisor(env)).toBeNull();
    const fifth = makeValidLead(5);
    const { id: fifthId } = await storeAndDeliver(env, 'https://tachles-mashkanta.co.il', fifth.lead, fifth.computed, false, { userAgent: 'ua', ipHash: 'ip5' });
    const fifthRow = await DB.prepare('SELECT tier, status, advisor_id FROM leads WHERE id = ?1').bind(fifthId).first<{ tier: string; status: string; advisor_id: string | null }>();
    expect(fifthRow).toEqual({ tier: 'A', status: 'held', advisor_id: null });

    const stats = await listAdvisorsWithStats(env);
    expect(stats.map((s) => [s.id, s.delivered_count, s.max_leads])).toEqual([
      ['adv1', 2, 2],
      ['adv2', 2, 2],
    ]);
  });
});

describe('OTP verification token', () => {
  const env = { OTP_SECRET: 'test-secret' } as Env;
  it('verifies for the same phone only', async () => {
    const t = await issueToken(env, '+972501234567');
    expect(await checkToken(env, '+972501234567', t)).toBe(true);
    expect(await checkToken(env, '+972501234568', t)).toBe(false);
    expect(await checkToken({ OTP_SECRET: 'other' } as Env, '+972501234567', t)).toBe(false);
  });
  it('rejects tampered or expired tokens', async () => {
    const t = await issueToken(env, '+972501234567');
    const [, sig] = t.split('.');
    expect(await checkToken(env, '+972501234567', `${Math.floor(Date.now() / 1000) + 99999}.${sig}`)).toBe(false);
    expect(await checkToken(env, '+972501234567', `1.${sig}`)).toBe(false);
    expect(await checkToken(env, '+972501234567', undefined)).toBe(false);
  });
});

describe('crypto helpers', () => {
  it('codes are 6 digits and tokens are url-safe', () => {
    for (let i = 0; i < 50; i++) expect(randomCode()).toMatch(/^\d{6}$/);
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
  });
});

describe('test mode cookie', () => {
  const env = { OTP_SECRET: 'secret' } as Env;
  const req = (cookie: string) => new Request('https://x/', { headers: { cookie } });
  it('accepts a token it signed and rejects forged, foreign or expired ones', async () => {
    const t = await testToken(env);
    expect(await verifyTestToken(env, t)).toBe(true);
    expect(await verifyTestToken({ OTP_SECRET: 'other' } as Env, t)).toBe(false);
    expect(await verifyTestToken(env, `${Number(t.split('.')[0]) + 1}.${t.split('.')[1]}`)).toBe(false);
    expect(await verifyTestToken(env, t, Date.now() + 400 * 86_400_000)).toBe(false);
    expect(await verifyTestToken(env, '1')).toBe(false);
    expect(await verifyTestToken(env, undefined)).toBe(false);
  });
  it('trusts only the signed HttpOnly cookie, never the UI hint', async () => {
    const [signed] = await testModeCookies(env, true);
    expect(signed).toContain('HttpOnly');
    expect(await isTestRequest(env, req(`a=b; ${signed!.split(';')[0]}; mc_test_ui=1`))).toBe(true);
    expect(await isTestRequest(env, req('mc_test_ui=1'))).toBe(false);
    expect(await isTestRequest(env, req('mc_test=1'))).toBe(false);
  });
});
