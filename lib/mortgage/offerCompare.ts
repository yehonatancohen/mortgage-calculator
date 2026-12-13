/**
 * Compare two mortgage offers (each a mix of tracks) on the two numbers that matter when choosing:
 * the first monthly payment and the total paid over the life of the loan.
 *
 * Assumptions, stated on the page: rates on prime and variable tracks stay where they are today,
 * and CPI-linked tracks are indexed at a constant annual inflation the user picks.
 */
import { payment } from './annuity';
import { indexedSpitzer } from './scenarios';

export type OfferTrackType = 'prime' | 'fixedUnlinked' | 'fixedLinked' | 'variableUnlinked' | 'variableLinked';

export const OFFER_TRACK_LABELS: Record<OfferTrackType, string> = {
  prime: 'פריים',
  fixedUnlinked: 'קבועה לא צמודה',
  fixedLinked: 'קבועה צמודה',
  variableUnlinked: 'משתנה לא צמודה',
  variableLinked: 'משתנה צמודה',
};

export const isLinked = (t: OfferTrackType) => t === 'fixedLinked' || t === 'variableLinked';

export interface OfferTrack {
  type: OfferTrackType;
  /** ₪ */
  amount: number;
  /** Annual percent, e.g. 4.5. For linked tracks: the real rate before indexation. */
  rate: number;
  years: number;
}

export interface OfferResult {
  amount: number;
  firstPayment: number;
  totalPaid: number;
  /** Total paid minus the amount borrowed: interest plus indexation. */
  cost: number;
  /** Share of the amount in CPI-linked tracks (0..1). */
  linkedShare: number;
  /** Share in tracks whose rate can change (prime + variable), 0..1. */
  changingShare: number;
}

export const validTrack = (t: OfferTrack) =>
  t.amount > 0 && t.amount <= 20_000_000 && t.rate >= 0.1 && t.rate <= 20 && t.years >= 1 && t.years <= 40;

export function evaluateOffer(tracks: OfferTrack[], annualInflationPct: number): OfferResult {
  let amount = 0, first = 0, total = 0, linked = 0, changing = 0;
  for (const t of tracks.filter(validTrack)) {
    const months = Math.round(t.years * 12);
    amount += t.amount;
    if (isLinked(t.type)) {
      const r = indexedSpitzer(t.amount, t.rate / 100, months, annualInflationPct / 100);
      first += r.firstPayment;
      total += r.totalPaid;
      linked += t.amount;
    } else {
      const p = payment(t.amount, t.rate / 100, months);
      first += p;
      total += p * months;
    }
    if (t.type === 'prime' || t.type === 'variableUnlinked' || t.type === 'variableLinked') changing += t.amount;
  }
  return {
    amount,
    firstPayment: first,
    totalPaid: total,
    cost: total - amount,
    linkedShare: amount ? linked / amount : 0,
    changingShare: amount ? changing / amount : 0,
  };
}

/* Share links: the whole comparison lives in the URL hash, nothing is stored on a server. */
const TYPES: OfferTrackType[] = ['prime', 'fixedUnlinked', 'fixedLinked', 'variableUnlinked', 'variableLinked'];

export interface OfferState {
  a: OfferTrack[];
  b: OfferTrack[];
  inflation: number;
  /** "b" is not a second offer but the Bank of Israel average on the same tracks as "a". It is never
   * written into the link: whoever opens it recomputes it (averageOffer), so a link can't present
   * made-up rates as the official average. */
  market?: boolean;
}

/** The same tracks, amounts and terms at this month's average rate (annual percent by track). */
export const averageOffer = (a: OfferTrack[], avg: Record<OfferTrackType, number>): OfferTrack[] =>
  a.map((t) => ({ ...t, rate: avg[t.type] }));

/** Compact, readable encoding: "a=0-400000-4.25-25,1-...;b=...;i=2". */
export function encodeOffers(s: OfferState): string {
  const enc = (ts: OfferTrack[]) => ts.filter(validTrack).map((t) => `${TYPES.indexOf(t.type)}-${Math.round(t.amount)}-${t.rate}-${t.years}`).join(',');
  return s.market ? `a=${enc(s.a)};i=${s.inflation};m=1` : `a=${enc(s.a)};b=${enc(s.b)};i=${s.inflation}`;
}

/** The share link's query string (/s/offer/?...): the same encoding with "&" instead of ";". */
export const offerQuery = (s: OfferState) => encodeOffers(s).replace(/;/g, '&');
export const offersFromQuery = (q: URLSearchParams) =>
  decodeOffers(['a', 'b', 'i', 'm'].map((k) => `${k}=${(q.get(k) ?? '').slice(0, 400)}`).join(';'));

export function decodeOffers(raw: string): OfferState | null {
  const parts = Object.fromEntries(raw.replace(/^#/, '').split(';').map((p) => p.split('=') as [string, string]));
  const dec = (v: string | undefined) =>
    (v ?? '')
      .split(',')
      .filter(Boolean)
      .slice(0, 6)
      .map((x) => {
        const [ti, amount, rate, years] = x.split('-').map(Number);
        return { type: TYPES[ti!] as OfferTrackType, amount: amount!, rate: rate!, years: years! };
      })
      .filter((t) => t.type && [t.amount, t.rate, t.years].every(Number.isFinite) && validTrack(t));
  const a = dec(parts.a), b = dec(parts.b);
  const market = parts.m === '1' && a.length > 0;
  const inflation = parts.i ? Number(parts.i) : NaN;
  if (!a.length && !b.length) return null;
  return {
    a,
    b: market ? [] : b,
    inflation: Number.isFinite(inflation) && inflation >= 0 && inflation <= 10 ? inflation : 2,
    ...(market ? { market } : {}),
  };
}
