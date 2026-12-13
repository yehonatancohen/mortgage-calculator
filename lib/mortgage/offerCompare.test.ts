import { describe, expect, it } from 'vitest';
import { averageOffer, decodeOffers, encodeOffers, evaluateOffer, offerQuery, offersFromQuery, type OfferTrack } from './offerCompare';
import { payment } from './annuity';

const fixed: OfferTrack = { type: 'fixedUnlinked', amount: 500_000, rate: 4.5, years: 25 };
const linked: OfferTrack = { type: 'fixedLinked', amount: 500_000, rate: 3, years: 25 };

describe('evaluateOffer', () => {
  it('non-linked tracks: a flat Spitzer payment for the whole term', () => {
    const r = evaluateOffer([fixed], 2);
    const p = payment(500_000, 0.045, 300);
    expect(r.firstPayment).toBeCloseTo(p, 6);
    expect(r.totalPaid).toBeCloseTo(p * 300, 4);
    expect(r.cost).toBeCloseTo(p * 300 - 500_000, 4);
    expect(r.linkedShare).toBe(0);
  });

  it('linked tracks cost more as inflation rises, and nothing extra at zero inflation', () => {
    const zero = evaluateOffer([linked], 0);
    expect(zero.totalPaid).toBeCloseTo(payment(500_000, 0.03, 300) * 300, 2);
    expect(evaluateOffer([linked], 3).totalPaid).toBeGreaterThan(evaluateOffer([linked], 2).totalPaid);
    expect(evaluateOffer([linked], 2).linkedShare).toBe(1);
  });

  it('sums tracks and reports the share of tracks whose rate can change', () => {
    const r = evaluateOffer([fixed, { type: 'prime', amount: 500_000, rate: 4.25, years: 25 }], 2);
    expect(r.amount).toBe(1_000_000);
    expect(r.changingShare).toBe(0.5);
  });

  it('ignores invalid tracks', () => {
    expect(evaluateOffer([{ ...fixed, rate: 90 }, { ...fixed, amount: 0 }], 2).amount).toBe(0);
  });
});

describe('share link encoding', () => {
  it('round-trips', () => {
    const s = { a: [fixed, linked], b: [{ type: 'prime' as const, amount: 1_000_000, rate: 4.25, years: 30 }], inflation: 2.5 };
    expect(decodeOffers(encodeOffers(s))).toEqual(s);
  });
  it('rejects junk and clamps inflation', () => {
    expect(decodeOffers('#<script>')).toBeNull();
    expect(decodeOffers('a=9-1-1-1;b=;i=2')).toBeNull();
    expect(decodeOffers('a=1-100000-4-20;i=99')!.inflation).toBe(2);
  });
});

describe('comparing with the market average', () => {
  const avg = { prime: 4.24, fixedUnlinked: 4.72, fixedLinked: 3.36, variableUnlinked: 4.53, variableLinked: 3.35 };
  it('keeps tracks, amounts and terms, and swaps only the rate', () => {
    expect(averageOffer([fixed, linked], avg)).toEqual([{ ...fixed, rate: 4.72 }, { ...linked, rate: 3.36 }]);
  });
  it('never carries the average rates in the link, so they cannot be faked', () => {
    const s = { a: [fixed], b: averageOffer([fixed], avg), inflation: 2, market: true };
    expect(encodeOffers(s)).toBe('a=1-500000-4.5-25;i=2;m=1');
    expect(decodeOffers('a=1-500000-4.5-25;b=1-500000-9-25;i=2;m=1')).toEqual({ a: [fixed], b: [], inflation: 2, market: true });
  });
  it('round-trips through the share query string, and ignores extra parameters', () => {
    const s = { a: [fixed, linked], b: [{ ...fixed, rate: 5 }], inflation: 2.5 };
    expect(offersFromQuery(new URLSearchParams(`${offerQuery(s)}&fbclid=x`))).toEqual(s);
    expect(offersFromQuery(new URLSearchParams('fbclid=x'))).toBeNull();
    expect(offersFromQuery(new URLSearchParams('a=1-500000-4.5-25&m=1'))).toEqual({ a: [fixed], b: [], inflation: 2, market: true });
  });
});
