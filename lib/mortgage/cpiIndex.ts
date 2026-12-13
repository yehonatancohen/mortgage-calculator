/**
 * Actual (not hypothetical) cumulative CPI change over a real elapsed period, for the
 * "what actually happened to my linked balance" section of the CPI-linkage calculator —
 * as opposed to indexedSpitzer's constant-inflation scenarios.
 *
 * Chains the series's own month-over-month % change rather than dividing two indexValue
 * levels, because CBS periodically rebases the index (data/cpi-index.json carries more than
 * one indexBase), so raw index levels from different bases are not comparable by division.
 */
export interface CpiMonth {
  year: number;
  month: number;
  percentMoM: number;
}

export interface CpiActualGrowth {
  monthsBack: number;
  cumulativePct: number;
  fromYear: number;
  fromMonth: number;
  toYear: number;
  toMonth: number;
}

export function cpiActualGrowth(series: readonly CpiMonth[], monthsBack: number): CpiActualGrowth {
  if (monthsBack <= 0 || monthsBack >= series.length) throw new Error(`monthsBack must be between 1 and ${series.length - 1}`);
  const recent = series.slice(series.length - monthsBack);
  let factor = 1;
  for (const m of recent) factor *= 1 + m.percentMoM / 100;
  const from = series[series.length - 1 - monthsBack];
  const to = series[series.length - 1];
  if (!from || !to) throw new Error('series too short for the requested window');
  return {
    monthsBack,
    cumulativePct: (factor - 1) * 100,
    fromYear: from.year,
    fromMonth: from.month,
    toYear: to.year,
    toMonth: to.month,
  };
}

/** Same as cpiActualGrowth, from a given month to the latest one. Null when the month is outside the series. */
export function cpiGrowthSince(series: readonly CpiMonth[], year: number, month: number): CpiActualGrowth | null {
  const i = series.findIndex((m) => m.year === year && m.month === month);
  return i < 0 || i >= series.length - 1 ? null : cpiActualGrowth(series, series.length - 1 - i);
}

/**
 * How much of today's balance on a CPI-linked track is indexation. The balance is (what would be
 * owed without linkage) x (1 + g), where g is the CPI rise since the loan was taken, so the linkage part
 * is balance x g / (1 + g). It holds for any rate, term or earlier partial repayment, because each
 * of those changes both sides by the same factor. This is the "הפרשי הצמדה" idea in bank reports.
 */
export const linkagePart = (balance: number, growthPct: number) => (balance * growthPct) / (100 + growthPct);
