import { describe, expect, it } from 'vitest';
import { cpiActualGrowth, cpiGrowthSince, linkagePart, payment, type CpiMonth } from '.';
import { cpiIndex } from '../data';

describe('cpiActualGrowth', () => {
  const series = cpiIndex.series as CpiMonth[];

  it('chains the real CBS series to known cumulative figures', () => {
    expect(cpiActualGrowth(series, 12).cumulativePct).toBeCloseTo(1.3962, 3);
    expect(cpiActualGrowth(series, 36).cumulativePct).toBeCloseTo(7.4166, 3);
    expect(cpiActualGrowth(series, 60).cumulativePct).toBeCloseTo(17.1466, 3);
    expect(cpiActualGrowth(series, 96).cumulativePct).toBeCloseTo(19.6116, 3);
  });

  it('reports the real from/to period', () => {
    const g = cpiActualGrowth(series, 12);
    expect(g).toMatchObject({ fromYear: 2025, fromMonth: 11, toYear: 2026, toMonth: 11 });
  });

  it('matches hand-chaining three known monthly changes', () => {
    const tiny: CpiMonth[] = [
      { year: 2024, month: 1, percentMoM: 0 },
      { year: 2024, month: 2, percentMoM: 1 },
      { year: 2024, month: 3, percentMoM: 2 },
      { year: 2024, month: 4, percentMoM: -1 },
    ];
    // (1.01 * 1.02 * 0.99 - 1) * 100
    expect(cpiActualGrowth(tiny, 3).cumulativePct).toBeCloseTo(1.9898, 3);
  });

  it('rejects an out-of-range window', () => {
    expect(() => cpiActualGrowth(series, 0)).toThrow();
    expect(() => cpiActualGrowth(series, series.length)).toThrow();
  });
});

describe('linkage part of today\'s balance', () => {
  const series = Array.from({ length: 61 }, (_, i) => ({ year: 2021 + Math.floor(i / 12), month: (i % 12) + 1, percentMoM: [0.3, -0.1, 0.6, 0][i % 4]! }));

  it('equals linked balance minus the same loan without linkage, month by month', () => {
    const r = 0.03 / 12, n = 300, months = series.length - 1;
    let linked = 500_000, plain = 500_000;
    const flat = payment(500_000, 0.03, n);
    for (let k = 0; k < months; k++) {
      linked *= 1 + series[k + 1]!.percentMoM / 100;
      linked = linked * (1 + r) - payment(linked, 0.03, n - k);
      plain = plain * (1 + r) - flat;
    }
    const g = cpiGrowthSince(series, 2021, 1)!;
    expect(g.monthsBack).toBe(months);
    expect(linkagePart(linked, g.cumulativePct)).toBeCloseTo(linked - plain, 4);
  });
  it('has no answer for a month outside the series or the latest month itself', () => {
    expect(cpiGrowthSince(series, 2019, 1)).toBeNull();
    expect(cpiGrowthSince(series, 2026, 1)).toBeNull();
  });
});
