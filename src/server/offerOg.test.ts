import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeOffers, type OfferState } from '../../lib/mortgage';
import { offerAverages } from '../../lib/data';
import { offerPreview, offerVerdict, summarizeOffers, withAverage } from '../ui/offerView';
import { offerImage } from './offerOg';

const state = (raw: string): OfferState => withAverage(decodeOffers(raw)!, offerAverages);
const TWO = 'a=0-400000-4.15-25,1-400000-4.85-25,3-400000-4.6-25;b=0-400000-4.2-25,2-400000-3.3-25,4-400000-3.4-25;i=2.5';

describe('offer preview', () => {
  it('says which offer costs less, by the same numbers as the calculator', () => {
    const s = state(TWO), v = summarizeOffers(s);
    expect(v.totalGap).toBeGreaterThan(0);
    expect(v.firstGap).toBeLessThan(0);
    const gap = v.totalGap.toLocaleString('en-US');
    expect(offerVerdict(v)).toContain(`הצעה א זולה יותר בסך התשלומים ב־₪${gap}`);
    expect(offerPreview(s, v).title).toBe(`הצעה א זולה יותר ב־₪${gap} בסך התשלומים`);
  });
  it('compares one offer with this month\'s averages', () => {
    const s = state('a=1-1000000-5.2-25;i=2;m=1'), v = summarizeOffers(s);
    expect(s.b[0]!.rate).toBe(offerAverages.fixedUnlinked);
    expect(offerVerdict(v, true)).toContain('יקרה מהממוצע');
    const avg = state(`a=1-1000000-${offerAverages.fixedUnlinked}-25;i=2;m=1`);
    expect(offerVerdict(summarizeOffers(avg), true)).toBe('ההצעה שלכם בדיוק כמו הממוצע.');
  });
  it('does not name a winner in the preview when the loan amounts differ', () => {
    const s = state('a=1-1000000-5-25;b=1-500000-5-25;i=2');
    expect(offerPreview(s, summarizeOffers(s)).title).toBe('השוואה בין שתי הצעות משכנתא');
  });
});

describe('offerImage', () => {
  const cases = { two: TWO, market: 'a=1-1000000-5.2-25;i=2;m=1', diff: 'a=1-1000000-5-25;b=1-500000-5-25;i=2', huge: 'a=2-20000000-20-40,2-20000000-20-40;b=1-20000000-20-40,1-20000000-19-40;i=10' };
  for (const [name, raw] of Object.entries(cases))
    it(`draws a small valid PNG (${name})`, async () => {
      const s = state(raw);
      const png = await offerImage(s, summarizeOffers(s));
      expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect(new DataView(png.buffer).getUint32(16)).toBe(960);
      expect(png.length).toBeLessThan(200_000);
      if (process.env.OG_OUT) writeFileSync(`${process.env.OG_OUT}/offer-${name}.png`, png);
    });
});
