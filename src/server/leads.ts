/**
 * Lead intake: validate → recompute every number on the server → score → store → deliver.
 * The browser's own figures are never trusted or stored as results.
 */
import { scoring } from '../../config/scoring';
import { limits, refinanceAssumptions, benchmarkRate } from '../../lib/data';
import {
  affordability,
  evaluateOffer,
  formatILS,
  formatPercent,
  isValidILMobile,
  OFFER_TRACK_LABELS,
  refinanceSavings,
  toE164IL,
  validTrack,
  type OfferResult,
  type OfferTrack,
  type OfferTrackType,
  type RefinanceResult,
} from '../../lib/mortgage';
import { scoreRefinanceLead, tierBuyerLead } from '../../lib/scoring/score';
import { toRefinanceInput, type RefiState, type TrackState } from '../ui/refinanceView';
import { CONSENT } from '../config/consent';
import { newId, randomToken } from './crypto';
import type { Env } from './env';
import { deliverySucceeded, notifyAdminReview, notifyAdvisor, notifyTestLead, type LeadSummary } from './notify';

const TIMINGS = ['now', 'months', 'checking'] as const;
const TAKEN = ['before2015', '2015to2019', '2020to2022', 'since2023', 'unknown'] as const;
const YNU = ['yes', 'no', 'unknown'] as const;
const GOALS = ['lower', 'shorten', 'consolidate', 'cashout', 'unknown'] as const;
const BUYER_TYPES = ['firstHome', 'replacementHome', 'additionalHome'] as const;
const DUPLICATE_WINDOW_DAYS = 30;

export const TIMING_LABEL: Record<string, string> = {
  now: 'עכשיו',
  months: 'בחודשים הקרובים',
  checking: 'רק בודק/ת',
};

export const TAKEN_LABEL: Record<string, string> = {
  before2015: 'לפני 2015',
  '2015to2019': '2015–2019',
  '2020to2022': '2020–2022',
  since2023: 'מ־2023 ואילך',
  unknown: 'לא ידוע',
};

export const YNU_LABEL: Record<string, string> = {
  yes: 'כן',
  no: 'לא',
  unknown: 'לא ידוע',
};

export const GOAL_LABEL: Record<string, string> = {
  lower: 'הקטנת החזר חודשי',
  shorten: 'קיצור תקופה',
  consolidate: 'איחוד הלוואות',
  cashout: 'תוספת לכל מטרה',
  unknown: 'לא ידוע',
};

export const BUYER_TYPE_LABEL: Record<string, string> = {
  firstHome: 'דירה ראשונה',
  replacementHome: 'משפרי דיור',
  additionalHome: 'דירה נוספת',
};

export const OUTCOME_LABEL: Record<string, string> = {
  contacted: 'נוצר קשר',
  meeting: 'נקבעה פגישה',
  closed: 'נסגר (לקוח)',
  not_relevant: 'לא רלוונטי',
};

export const timingLabel = (t: string) => TIMING_LABEL[t] ?? t;

export interface LeadPayload {
  kind: 'refinance' | 'buyer';
  firstName: string;
  phone: string;
  token: string;
  timing: (typeof TIMINGS)[number];
  consentContact: boolean;
  consentMarketing?: boolean;
  inputs: Record<string, unknown>;
  entryPage?: string;
  utm?: Record<string, string>;
  referrer?: string;
  /** First-party session id (see src/scripts/analytics.ts), joined to tachles-analytics.sessions
   * by the sibling tachles-admin project. Optional: absent when the beacon never ran (e.g. an
   * ad/privacy blocker) or ANALYTICS isn't bound. */
  sessionId?: string;
}

type Valid<T> = { ok: true; value: T } | { ok: false; error: string };

const num = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null);
const oneOf = <T extends readonly string[]>(v: unknown, list: T): T[number] | undefined => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T[number]) : undefined);
const cleanText = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max) : '');

export function validateLead(p: Partial<LeadPayload> | null): Valid<LeadPayload & { phoneE164: string }> {
  if (!p || (p.kind !== 'refinance' && p.kind !== 'buyer')) return { ok: false, error: 'invalid_kind' };
  const firstName = cleanText(p.firstName, 40);
  if (firstName.length < 2) return { ok: false, error: 'invalid_name' };
  if (typeof p.phone !== 'string' || !isValidILMobile(p.phone)) return { ok: false, error: 'invalid_phone' };
  const phoneE164 = toE164IL(p.phone)!;
  if (p.consentContact !== true) return { ok: false, error: 'consent_required' };
  const timing = oneOf(p.timing, TIMINGS);
  if (!timing) return { ok: false, error: 'invalid_timing' };
  if (!p.inputs || typeof p.inputs !== 'object') return { ok: false, error: 'invalid_inputs' };
  const utm = Object.fromEntries(
    Object.entries(p.utm ?? {})
      .filter(([k]) => /^utm_(source|medium|campaign|term|content)$/.test(k))
      .map(([k, v]) => [k, cleanText(v, 120)]),
  );
  return {
    ok: true,
    value: {
      kind: p.kind,
      firstName,
      phone: p.phone,
      phoneE164,
      token: typeof p.token === 'string' ? p.token : '',
      timing,
      consentContact: true,
      consentMarketing: p.consentMarketing === true,
      inputs: p.inputs,
      entryPage: cleanText(p.entryPage, 200) || '/',
      utm,
      referrer: cleanText(p.referrer, 300),
      sessionId: cleanText(p.sessionId, 64) || undefined,
    },
  };
}

export interface Computed {
  inputs: Record<string, unknown>;
  results: Record<string, unknown>;
  score: number | null;
  scoreDetail: unknown;
  tier: 'A' | 'B' | 'C';
  lines: [string, string][];
}

const TRACK_TYPES = ['fixed', 'prime', 'variable'] as const;
const TRACK_LABEL = { fixed: 'קבועה', prime: 'פריים', variable: 'משתנה' } as const;
const MAX_TRACKS = 6;

/** Tracks arrive from the browser; keep only well-formed ones, or none at all. */
function cleanTracks(v: unknown): TrackState[] | undefined {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_TRACKS) return undefined;
  const out: TrackState[] = [];
  for (const item of v) {
    const t = (item ?? {}) as Record<string, unknown>;
    const amount = num(t.amount, 1, 20_000_000);
    const rate = num(t.rate, 0.1, 20);
    const type = oneOf(t.type, TRACK_TYPES);
    if (amount === null || rate === null || !type) return undefined;
    const years = num(t.years, 1, 40);
    const margin = num(t.margin, -3, 5);
    out.push({ amount: Math.round(amount), rate, type, years: years === null ? undefined : Math.round(years), margin: type === 'fixed' || margin === null ? undefined : margin });
  }
  return out;
}

const OFFER_TRACK_TYPES = ['prime', 'fixedUnlinked', 'fixedLinked', 'variableUnlinked', 'variableLinked'] as const;

function cleanOfferTracks(v: unknown): OfferTrack[] {
  if (!Array.isArray(v)) return [];
  const out: OfferTrack[] = [];
  for (const item of v.slice(0, MAX_TRACKS)) {
    const t = (item ?? {}) as Record<string, unknown>;
    const type = oneOf(t.type, OFFER_TRACK_TYPES) as OfferTrackType | undefined;
    const amount = num(t.amount, 1, 20_000_000);
    const rate = num(t.rate, 0.1, 20);
    const years = num(t.years, 1, 40);
    if (!type || amount === null || rate === null || years === null) continue;
    const candidate: OfferTrack = { type, amount: Math.round(amount), rate, years: Math.round(years) };
    if (validTrack(candidate)) out.push(candidate);
  }
  return out;
}

function formatOfferSummary(res: Partial<OfferResult>): string {
  const amount = Math.round(Number(res.amount ?? 0));
  const first = Math.round(Number(res.firstPayment ?? 0));
  const total = Math.round(Number(res.totalPaid ?? 0));
  return `${formatILS(amount)} · החזר ראשון ${formatILS(first)} · סך תשלומים ${formatILS(total)}`;
}

function formatOfferTracksText(tracks: OfferTrack[]): string {
  return tracks.map((t) => `${OFFER_TRACK_LABELS[t.type]} ${formatILS(t.amount)} ב־${t.rate}% (${t.years} שנים)`).join(' · ');
}

/**
 * Formats stored `inputs_json` + `results_json` into Hebrew label/value rows.
 * Shared across live intake (`computeRefinance`/`computeBuyer`), manual `/admin/` delivery,
 * and the advisor's `/lead/[token]/` status page so raw English enum keys never leak.
 */
export function formatStoredLeadLines(
  kind: 'refinance' | 'buyer',
  inputs: Record<string, unknown>,
  results: Record<string, unknown>,
): [string, string][] {
  if (kind === 'buyer') {
    if (inputs.source === 'offerCompare') {
      const aTracks = cleanOfferTracks(inputs.a);
      const bTracks = cleanOfferTracks(inputs.b);
      const resA = (results.a ?? {}) as Partial<OfferResult>;
      const resB = (results.b ?? {}) as Partial<OfferResult>;
      const inflation = Number(inputs.inflation ?? results.inflation ?? 2);
      const second = inputs.market === true ? 'ממוצע בנק ישראל' : 'הצעה ב';
      const lines: [string, string][] = [['סוג פנייה', 'השוואת הצעות משכנתא']];
      if (aTracks.length > 0 && Number(resA.amount ?? 0) > 0) {
        lines.push(['הצעה א — סיכום', formatOfferSummary(resA)]);
        lines.push(['הצעה א — מסלולים', formatOfferTracksText(aTracks)]);
      }
      if (bTracks.length > 0 && Number(resB.amount ?? 0) > 0) {
        lines.push([`${second} — סיכום`, formatOfferSummary(resB)]);
        lines.push([`${second} — מסלולים`, formatOfferTracksText(bTracks)]);
      }
      lines.push(['הנחת אינפלציה בחישוב', `${inflation}%`]);
      if (Number(resA.amount ?? 0) > 0 && Number(resB.amount ?? 0) > 0) {
        const totalA = Number(resA.totalPaid ?? 0);
        const totalB = Number(resB.totalPaid ?? 0);
        const cheaper = totalA <= totalB ? 'הצעה א' : second;
        const gap = Math.round(Math.abs(totalA - totalB));
        lines.push(['פער בסך התשלומים', `${cheaper} ${cheaper === 'ממוצע בנק ישראל' ? 'זול' : 'זולה'} ב־${formatILS(gap)}`]);
      }
      return lines;
    }

    const netIncome = Number(inputs.netIncome ?? 0);
    const obligations = Number(inputs.obligations ?? 0);
    const equity = Number(inputs.equity ?? 0);
    const years = inputs.years !== undefined ? String(inputs.years) : null;
    const buyerType = typeof inputs.buyerType === 'string' ? (BUYER_TYPE_LABEL[inputs.buyerType] ?? inputs.buyerType) : '—';
    const maxPrice = Number(results.maxPrice ?? 0);
    const loanAtMaxPrice = Number(results.loanAtMaxPrice ?? 0);
    const lines: [string, string][] = [
      ['הכנסה נטו', formatILS(netIncome)],
      ['הון עצמי', formatILS(equity)],
    ];
    if (obligations > 0) lines.push(['התחייבויות חודשיות', formatILS(obligations)]);
    if (years) lines.push(['תקופה מבוקשת (שנים)', years]);
    lines.push(['סוג רכישה', buyerType]);
    if (maxPrice > 0) lines.push(['מחיר דירה משוער (מקסימום)', formatILS(maxPrice)]);
    if (loanAtMaxPrice > 0) lines.push(['משכנתא משוערת', formatILS(loanAtMaxPrice)]);
    return lines;
  }

  const lines: [string, string][] = [
    ['יתרה', formatILS(Number(inputs.balance ?? 0))],
    ['החזר חודשי', formatILS(Number(inputs.payment ?? 0))],
    ['שנים שנותרו', String(inputs.years ?? '—')],
  ];
  const r = results as Partial<RefinanceResult>;
  if (r.ok && r.netTotal && r.fee && typeof r.currentRate === 'number') {
    lines.push(['ריבית אפקטיבית משוערת', formatPercent(r.currentRate)]);
    lines.push(['חיסכון נטו משוער (מקרה טיפוסי)', formatILS(Math.max(0, r.netTotal.mid))]);
    lines.push(['טווח אפשרי', `${formatILS(Math.max(0, r.netTotal.low))}–${formatILS(r.netTotal.high)}`]);
    lines.push(
      r.feeReported
        ? ['עמלת פירעון מהדוח (מדויקת, ליד איכותי)', formatILS(r.fee.mid)]
        : ['עמלת פירעון משוערת', `${formatILS(r.fee.low)}–${formatILS(r.fee.high)}`],
    );
    const tracks = cleanTracks(inputs.tracks) ?? [];
    const keptList = Array.isArray(r.kept) ? r.kept : [];
    for (const [i, t] of tracks.entries()) {
      const kept = keptList.find((k) => k.index === i);
      const margin = t.margin === undefined ? '' : t.type === 'prime' ? `, פריים פחות ${t.margin}%` : `, מרווח ${t.margin}%`;
      lines.push([
        `מסלול ${i + 1}`,
        `${TRACK_LABEL[t.type]} ${formatILS(t.amount)} ב־${t.rate}%${margin}${t.years ? `, ${t.years} שנים` : ''}${kept ? ' (לא נכלל במחזור)' : ''}`,
      ]);
    }
  }
  if (typeof inputs.taken === 'string') lines.push(['נלקחה', TAKEN_LABEL[inputs.taken] ?? inputs.taken]);
  if (typeof inputs.hasFixed === 'string') lines.push(['מסלול קבוע', YNU_LABEL[inputs.hasFixed] ?? inputs.hasFixed]);
  if (typeof inputs.goal === 'string') lines.push(['מטרה', GOAL_LABEL[inputs.goal] ?? inputs.goal]);
  return lines;
}

export function computeRefinance(raw: Record<string, unknown>, phoneVerified: boolean, timing: string, entryPage: string): Computed | null {
  const balance = num(raw.balance, 10_000, 20_000_000);
  const monthly = num(raw.payment, 100, 200_000);
  const years = num(raw.years, 1, 40);
  if (balance === null || monthly === null || years === null) return null;
  const tracks = cleanTracks(raw.tracks);
  const reportedFee = num(raw.reportedFee, 0, 5_000_000);
  const inputs: RefiState = {
    // With tracks, the balance is what the tracks add up to, never a separate client number.
    balance: tracks ? Math.round(tracks.reduce((s, t) => s + t.amount, 0)) : Math.round(balance),
    payment: Math.round(monthly),
    years: Math.round(years),
    taken: oneOf(raw.taken, TAKEN),
    hasFixed: oneOf(raw.hasFixed, YNU),
    goal: oneOf(raw.goal, GOALS),
    tracks,
    reportedFee: reportedFee === null ? undefined : Math.round(reportedFee),
  };
  const a = refinanceAssumptions();
  const r = refinanceSavings(toRefinanceInput(inputs), a);
  const answered = [inputs.taken, inputs.hasFixed, inputs.goal].filter(Boolean).length;
  const s = scoreRefinanceLead(
    {
      balance: inputs.balance,
      months: inputs.years * 12,
      phoneVerified,
      currentRate: r.ok ? r.currentRate : null,
      benchmarkRate: a.benchmarkRate,
      netSavingsLow: r.ok ? r.netTotal.low : null,
      netSavingsHigh: r.ok ? r.netTotal.high : null,
      netSavingsMid: r.ok ? r.netTotal.mid : null,
      feeHigh: r.ok ? r.fee.high : null,
      timing,
      goal: inputs.goal ?? null,
      answered,
      entryPage,
    },
    scoring,
  );
  const inputsRecord = { ...inputs } as Record<string, unknown>;
  const resultsRecord = r as unknown as Record<string, unknown>;
  const lines = formatStoredLeadLines('refinance', inputsRecord, resultsRecord);
  return { inputs: inputsRecord, results: resultsRecord, score: s.total, scoreDetail: s, tier: s.tier, lines };
}

export function computeBuyer(raw: Record<string, unknown>, phoneVerified: boolean, timing: string): Computed | null {
  if (raw.source === 'offerCompare') {
    const a = cleanOfferTracks(raw.a);
    const b = cleanOfferTracks(raw.b);
    if (a.length === 0 && b.length === 0) return null;
    const inflation = num(raw.inflation, 0, 10) ?? 2;
    const resA = evaluateOffer(a, inflation);
    const resB = evaluateOffer(b, inflation);
    const loan = Math.max(resA.amount, resB.amount);
    if (loan <= 0) return null;
    const t = tierBuyerLead({ loan, phoneVerified, timing }, scoring);
    const inputs: Record<string, unknown> = { source: 'offerCompare', a, b, inflation, ...(raw.market === true ? { market: true } : {}) };
    const resultsRecord: Record<string, unknown> = { a: resA, b: resB, inflation };
    const lines = formatStoredLeadLines('buyer', inputs, resultsRecord);
    return { inputs, results: resultsRecord, score: null, scoreDetail: t, tier: t.tier, lines };
  }

  const netIncome = num(raw.netIncome, 1_000, 1_000_000);
  const obligations = num(raw.obligations, 0, 1_000_000);
  const equity = num(raw.equity, 0, 50_000_000);
  const years = num(raw.years, 4, 30);
  const buyerType = oneOf(raw.buyerType, BUYER_TYPES);
  if (netIncome === null || obligations === null || equity === null || years === null || !buyerType) return null;
  const inputs = { netIncome, obligations, equity, years, buyerType };
  const rate = benchmarkRate();
  const res = affordability({
    netIncome,
    obligations,
    equity,
    annualRate: rate,
    months: years * 12,
    maxPaymentToIncome: limits.recommendedPaymentToIncome,
    maxLtv: limits.maxLtv[buyerType],
  });
  const t = tierBuyerLead({ loan: res.loanAtMaxPrice, phoneVerified, timing }, scoring);
  const resultsRecord = { ...res, rate } as Record<string, unknown>;
  const lines = formatStoredLeadLines('buyer', inputs, resultsRecord);
  return { inputs, results: resultsRecord, score: null, scoreDetail: t, tier: t.tier, lines };
}

export interface AdvisorCandidate {
  id: string;
  name: string;
  email: string | null;
  webhook_url: string | null;
}

export interface AdvisorWithStats extends AdvisorCandidate {
  active: number;
  max_leads: number | null;
  notes: string | null;
  created_at: string;
  delivered_count: number;
  contacted_count: number;
  meeting_count: number;
  closed_count: number;
  not_relevant_count: number;
  last_delivered_at: string | null;
}

/**
 * Seeds the legacy `default` advisor from env vars ONLY when the `advisors` table is empty AND
 * a real delivery channel (`ADVISOR_EMAIL` or `ADVISOR_WEBHOOK_URL`) is configured. Never inserts
 * an unreachable null-email placeholder that would swallow Tier A leads.
 */
export async function seedEnvAdvisorIfEmpty(env: Env): Promise<void> {
  const email = env.ADVISOR_EMAIL?.trim() || null;
  const webhook = env.ADVISOR_WEBHOOK_URL?.trim() || null;
  if (!email && !webhook) return;
  const anyRow = await env.DB.prepare('SELECT id FROM advisors LIMIT 1').first<{ id: string }>();
  if (anyRow) return;
  await env.DB.prepare('INSERT OR IGNORE INTO advisors (id, name, email, webhook_url, active) VALUES (?1, ?2, ?3, ?4, 1)')
    .bind('default', env.ADVISOR_NAME?.trim() || 'Advisor', email, webhook)
    .run();
}

/**
 * Picks the next eligible active advisor using least-recently-delivered round-robin, respecting
 * per-advisor `max_leads` trial caps (e.g. first 5 leads free per advisor). Returns `null` when
 * no active advisor has a configured delivery channel and remaining quota.
 */
export async function pickNextAdvisor(env: Env): Promise<AdvisorCandidate | null> {
  await seedEnvAdvisorIfEmpty(env);
  const fallbackHook = env.ADVISOR_WEBHOOK_URL?.trim() ?? '';
  try {
    return (
      (await env.DB.prepare(
        `SELECT a.id, a.name, a.email, a.webhook_url
         FROM advisors a
         LEFT JOIN leads l ON l.advisor_id = a.id AND l.status = 'delivered' AND l.is_test = 0
         WHERE a.active = 1
           AND ((a.email IS NOT NULL AND trim(a.email) != '')
                OR (a.webhook_url IS NOT NULL AND trim(a.webhook_url) != '')
                OR ?1 != '')
         GROUP BY a.id
         HAVING a.max_leads IS NULL OR COUNT(l.id) < a.max_leads
         ORDER BY (MAX(l.delivered_at) IS NOT NULL) ASC, MAX(l.delivered_at) ASC, a.created_at ASC
         LIMIT 1`,
      )
        .bind(fallbackHook)
        .first<AdvisorCandidate>()) ?? null
    );
  } catch {
    // Graceful fallback before migration 0005_advisor_quotas.sql is applied on remote D1.
    return (
      (await env.DB.prepare(
        `SELECT a.id, a.name, a.email, a.webhook_url
         FROM advisors a
         LEFT JOIN leads l ON l.advisor_id = a.id AND l.status = 'delivered' AND l.is_test = 0
         WHERE a.active = 1
           AND ((a.email IS NOT NULL AND trim(a.email) != '')
                OR (a.webhook_url IS NOT NULL AND trim(a.webhook_url) != '')
                OR ?1 != '')
         GROUP BY a.id
         ORDER BY (MAX(l.delivered_at) IS NOT NULL) ASC, MAX(l.delivered_at) ASC, a.created_at ASC
         LIMIT 1`,
      )
        .bind(fallbackHook)
        .first<AdvisorCandidate>()) ?? null
    );
  }
}

export async function listAdvisorsWithStats(env: Env): Promise<AdvisorWithStats[]> {
  await seedEnvAdvisorIfEmpty(env);
  try {
    const { results } = await env.DB.prepare(
      `SELECT a.id, a.name, a.email, a.webhook_url, a.active, a.max_leads, a.notes, a.created_at,
         COUNT(l.id) AS delivered_count,
         SUM(CASE WHEN l.outcome = 'contacted' THEN 1 ELSE 0 END) AS contacted_count,
         SUM(CASE WHEN l.outcome = 'meeting' THEN 1 ELSE 0 END) AS meeting_count,
         SUM(CASE WHEN l.outcome = 'closed' THEN 1 ELSE 0 END) AS closed_count,
         SUM(CASE WHEN l.outcome = 'not_relevant' THEN 1 ELSE 0 END) AS not_relevant_count,
         MAX(l.delivered_at) AS last_delivered_at
       FROM advisors a
       LEFT JOIN leads l ON l.advisor_id = a.id AND l.status = 'delivered' AND l.is_test = 0
       GROUP BY a.id
       ORDER BY a.active DESC, a.created_at ASC`,
    ).all<AdvisorWithStats>();
    return results;
  } catch {
    const { results } = await env.DB.prepare(
      `SELECT a.id, a.name, a.email, a.webhook_url, a.active, NULL AS max_leads, NULL AS notes, a.created_at,
         COUNT(l.id) AS delivered_count,
         SUM(CASE WHEN l.outcome = 'contacted' THEN 1 ELSE 0 END) AS contacted_count,
         SUM(CASE WHEN l.outcome = 'meeting' THEN 1 ELSE 0 END) AS meeting_count,
         SUM(CASE WHEN l.outcome = 'closed' THEN 1 ELSE 0 END) AS closed_count,
         SUM(CASE WHEN l.outcome = 'not_relevant' THEN 1 ELSE 0 END) AS not_relevant_count,
         MAX(l.delivered_at) AS last_delivered_at
       FROM advisors a
       LEFT JOIN leads l ON l.advisor_id = a.id AND l.status = 'delivered' AND l.is_test = 0
       GROUP BY a.id
       ORDER BY a.active DESC, a.created_at ASC`,
    ).all<AdvisorWithStats>();
    return results;
  }
}

export async function storeAndDeliver(
  env: Env,
  origin: string,
  lead: LeadPayload & { phoneE164: string },
  computed: Computed,
  phoneVerified: boolean,
  meta: { userAgent: string; ipHash: string; isTest?: boolean },
): Promise<{ id: string }> {
  const isTest = meta.isTest === true;
  const id = newId();
  const statusToken = randomToken();
  // Test and real leads are de-duplicated separately, so testing with your own number never
  // turns a later real lead from that number into a "duplicate" (or the other way round).
  const dup = await env.DB.prepare(
    `SELECT id FROM leads WHERE phone = ?1 AND created_at > datetime('now', ?2) AND status != 'duplicate' AND is_test = ?3 ORDER BY created_at DESC LIMIT 1`,
  )
    .bind(lead.phoneE164, `-${DUPLICATE_WINDOW_DAYS} days`, isTest ? 1 : 0)
    .first<{ id: string }>();

  let advisor: AdvisorCandidate | null = null;
  let status: 'delivered' | 'held' | 'nurture' | 'duplicate';
  let heldReason: string | undefined;

  if (dup) {
    status = 'duplicate';
  } else if (computed.tier === 'A') {
    if (isTest) {
      // A test lead keeps the status a real one would get (so routing can be checked) without touching advisors.
      status = 'delivered';
    } else {
      advisor = await pickNextAdvisor(env);
      if (advisor) {
        status = 'delivered';
      } else {
        // Hold Tier A rather than marking it "delivered" to nobody when no advisor has capacity.
        status = 'held';
        heldReason = 'no_available_advisor';
      }
    }
  } else if (computed.tier === 'B') {
    status = 'held';
  } else {
    status = 'nurture';
  }

  await env.DB.prepare(
    `INSERT INTO leads (id, kind, first_name, phone, phone_verified, timing, consent_contact, consent_marketing, consent_version,
       inputs_json, results_json, score, score_json, scoring_version, tier, status, advisor_id, delivered_at, status_token,
       duplicate_of, entry_page, utm_json, referrer, user_agent, ip_hash, session_id, is_test)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26)`,
  )
    .bind(
      id,
      lead.kind,
      lead.firstName,
      lead.phoneE164,
      phoneVerified ? 1 : 0,
      lead.timing,
      lead.consentMarketing ? 1 : 0,
      CONSENT.version,
      JSON.stringify(computed.inputs),
      JSON.stringify(computed.results),
      computed.score,
      JSON.stringify(computed.scoreDetail),
      scoring.version,
      computed.tier,
      status,
      advisor?.id ?? null,
      advisor ? new Date().toISOString() : null,
      statusToken,
      dup?.id ?? null,
      lead.entryPage ?? '/',
      JSON.stringify(lead.utm ?? {}),
      lead.referrer ?? '',
      meta.userAgent.slice(0, 300),
      meta.ipHash,
      lead.sessionId ?? null,
      isTest ? 1 : 0,
    )
    .run();
  await logEvent(env, id, 'created', { tier: computed.tier, status, test: isTest, ...(heldReason ? { heldReason } : {}) });

  // Best-effort: tag the visitor's analytics session with this lead id, so tachles-admin can
  // join the journey without re-reading PII from here. Never blocks lead delivery.
  if (env.ANALYTICS && lead.sessionId && !isTest) {
    await env.ANALYTICS.prepare(`UPDATE sessions SET lead_id = ?1 WHERE id = ?2`).bind(id, lead.sessionId).run().catch(() => {});
  }

  const localPhone = lead.phoneE164.replace('+972', '0');
  const summary: LeadSummary = {
    id,
    kind: lead.kind,
    firstName: lead.firstName,
    phone: localPhone,
    phoneVerified,
    timing: lead.timing,
    tier: computed.tier,
    score: computed.score,
    statusUrl: `${origin}/lead/${statusToken}/`,
    lines: [['טלפון', localPhone], ['מתי לפעול', timingLabel(lead.timing)], ...computed.lines],
  };

  if (isTest) {
    const r = await notifyTestLead(env, summary, status);
    await logEvent(env, id, r.email ? 'test_notified' : 'notify_failed', { ...r, to: 'ADMIN_EMAIL' });
  } else if (advisor) {
    const r = await notifyAdvisor(env, advisor, summary);
    if (deliverySucceeded(r)) {
      await logEvent(env, id, 'delivered', { advisorId: advisor.id, ...r });
    } else {
      // Revert to 'held' so the lead isn't lost and doesn't burn the advisor's trial quota.
      await env.DB.prepare(`UPDATE leads SET status = 'held', advisor_id = NULL, delivered_at = NULL WHERE id = ?1`).bind(id).run();
      await logEvent(env, id, 'notify_failed', { advisorId: advisor.id, ...r, emailConfigured: Boolean(env.RESEND_API_KEY && env.EMAIL_FROM) });
      await notifyAdminReview(env, summary, 'https://admin.tachles-mashkanta.co.il/leads/?status=held', 'שליחת ליד דרגה A ליועץ נכשלה — הליד הועבר להמתנה בניהול.');
    }
  } else if (status === 'held') {
    const intro =
      heldReason === 'no_available_advisor'
        ? 'ליד דרגה A ממתין להקצאה — אין כרגע יועץ פעיל עם מכסה פנויה.'
        : 'ליד ממתין לבדיקה ידנית.';
    await notifyAdminReview(env, summary, 'https://admin.tachles-mashkanta.co.il/leads/?status=held', intro);
  }
  return { id };
}

export type DeliverHeldResult = { ok: true; advisorName: string } | { ok: false; reason: 'not_found' | 'no_advisor' | 'notify_failed' };

export async function deliverHeldLead(env: Env, origin: string, id: string, preferredAdvisorId?: string): Promise<DeliverHeldResult> {
  // Requiring phone_verified here would block every held lead now that SMS verification is
  // disabled (see api/lead.ts) — every lead is currently phone_verified = 0.
  const lead = await env.DB.prepare('SELECT * FROM leads WHERE id = ?1').bind(id).first<Record<string, string | number | null>>();
  if (!lead || lead.status === 'delivered' || lead.is_test) return { ok: false, reason: 'not_found' };

  let advisor: AdvisorCandidate | null = null;
  if (preferredAdvisorId && preferredAdvisorId !== 'auto') {
    advisor =
      (await env.DB.prepare('SELECT id, name, email, webhook_url FROM advisors WHERE id = ?1 AND active = 1')
        .bind(preferredAdvisorId)
        .first<AdvisorCandidate>()) ?? null;
  } else {
    advisor = await pickNextAdvisor(env);
  }
  if (!advisor) return { ok: false, reason: 'no_advisor' };

  let inputs: Record<string, unknown> = {};
  let results: Record<string, unknown> = {};
  try {
    inputs = JSON.parse(String(lead.inputs_json ?? '{}')) as Record<string, unknown>;
  } catch {
    inputs = {};
  }
  try {
    results = JSON.parse(String(lead.results_json ?? '{}')) as Record<string, unknown>;
  } catch {
    results = {};
  }

  const kind = (lead.kind === 'buyer' ? 'buyer' : 'refinance') as 'refinance' | 'buyer';
  const localPhone = String(lead.phone).replace('+972', '0');
  const summary: LeadSummary = {
    id,
    kind,
    firstName: String(lead.first_name),
    phone: localPhone,
    phoneVerified: Number(lead.phone_verified) === 1,
    timing: lead.timing as string | null,
    tier: 'A',
    score: lead.score as number | null,
    statusUrl: `${origin}/lead/${lead.status_token}/`,
    lines: [['טלפון', localPhone], ['מתי לפעול', timingLabel(String(lead.timing ?? ''))], ...formatStoredLeadLines(kind, inputs, results)],
  };

  const r = await notifyAdvisor(env, advisor, summary);
  if (!deliverySucceeded(r)) {
    await logEvent(env, id, 'notify_failed', { manual: true, advisorId: advisor.id, ...r, emailConfigured: Boolean(env.RESEND_API_KEY && env.EMAIL_FROM) });
    return { ok: false, reason: 'notify_failed' };
  }

  await env.DB.prepare(`UPDATE leads SET status = 'delivered', tier = 'A', advisor_id = ?2, delivered_at = ?3 WHERE id = ?1`)
    .bind(id, advisor.id, new Date().toISOString())
    .run();
  await logEvent(env, id, 'delivered', { manual: true, advisorId: advisor.id, ...r });
  return { ok: true, advisorName: advisor.name };
}

export async function logEvent(env: Env, leadId: string, type: string, data: unknown) {
  await env.DB.prepare('INSERT INTO lead_events (lead_id, type, data) VALUES (?1, ?2, ?3)').bind(leadId, type, JSON.stringify(data)).run();
}
