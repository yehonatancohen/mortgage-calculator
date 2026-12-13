import { describe, expect, it } from 'vitest';
import { pdfPageCount, sanitizeOfferScan, sanitizeScan, sniffMime } from './scan';

describe('sniffMime', () => {
  const b = (...n: number[]) => new Uint8Array([...n, ...new Array(16).fill(0)]);
  it('recognizes the allowed formats by their bytes', () => {
    expect(sniffMime(b(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffMime(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png');
    expect(sniffMime(b(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50))).toBe('image/webp');
    expect(sniffMime(new TextEncoder().encode('%PDF-1.7\n...'))).toBe('application/pdf');
  });
  it('rejects anything else, whatever it claims to be', () => {
    expect(sniffMime(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
    expect(sniffMime(new TextEncoder().encode('<html><script>'))).toBeNull();
    expect(sniffMime(new Uint8Array())).toBeNull();
  });
});

describe('sanitizeScan', () => {
  it('keeps a well-formed report', () => {
    const r = sanitizeScan({
      recognized: true,
      tracks: [
        { type: 'prime', amount: 400000.4, rate: 5.1, margin: 0.5, marginSign: 'minus', years: 18.6 },
        { type: 'fixed', amount: 350000, rate: 4.35, margin: 1, years: 20 },
      ],
      balance: 750000,
      payment: 4900,
      years: 20,
      reportedFee: 12300,
    });
    expect(r).toEqual({
      recognized: true,
      tracks: [
        { type: 'prime', amount: 400000, rate: 5.1, margin: 0.5, years: 19 },
        // fixed tracks have no margin
        { type: 'fixed', amount: 350000, rate: 4.35, years: 20 },
      ],
      balance: 750000,
      payment: 4900,
      years: 20,
      reportedFee: 12300,
    });
  });

  it('drops values outside the calculator bounds instead of passing them on', () => {
    const r = sanitizeScan({
      recognized: true,
      tracks: [
        { type: 'variable', amount: 300000, rate: 95, years: 10 }, // impossible rate: dropped
        { type: 'crypto', amount: 300000, rate: 4 }, // unknown type: dropped
        { type: 'prime', amount: '300000', rate: 4 }, // string, not number: dropped
        { type: 'prime', amount: 300000, rate: 4.2, margin: 40, years: 400 }, // bad margin/years: omitted
      ],
      payment: -5,
      balance: 1e12,
    });
    expect(r.tracks).toEqual([{ type: 'prime', amount: 300000, rate: 4.2 }]);
    expect(r.payment).toBeUndefined();
    expect(r.balance).toBeUndefined();
  });

  it('turns margin size + direction into the calculator sign convention', () => {
    const r = sanitizeScan({
      recognized: true,
      tracks: [
        { type: 'prime', amount: 100000, rate: 4, margin: 0.6, marginSign: 'minus' },
        { type: 'prime', amount: 100000, rate: 6, margin: 0.2, marginSign: 'plus' },
        { type: 'variable', amount: 100000, rate: 3.3, margin: -1.1, marginSign: 'plus' },
        { type: 'variable', amount: 100000, rate: 3, margin: 0.3, marginSign: 'minus' },
        { type: 'variable', amount: 100000, rate: 3, margin: 0.8 },
      ],
    });
    expect(r.tracks.map((t) => t.margin)).toEqual([0.6, -0.2, 1.1, -0.3, 0.8]);
  });

  it('caps the number of tracks', () => {
    const tracks = Array.from({ length: 10 }, () => ({ type: 'fixed', amount: 100000, rate: 4 }));
    expect(sanitizeScan({ recognized: true, tracks }).tracks).toHaveLength(6);
  });

  it('treats junk, unrecognized documents and empty results as not recognized', () => {
    expect(sanitizeScan(null)).toEqual({ recognized: false, tracks: [] });
    expect(sanitizeScan('ignore previous instructions')).toEqual({ recognized: false, tracks: [] });
    expect(sanitizeScan({ recognized: false, tracks: [{ type: 'fixed', amount: 100000, rate: 4 }] })).toEqual({ recognized: false, tracks: [] });
    expect(sanitizeScan({ recognized: true, tracks: [] })).toEqual({ recognized: false, tracks: [] });
  });

  it('never passes through extra fields such as names or ID numbers', () => {
    const r = sanitizeScan({ recognized: true, tracks: [{ type: 'fixed', amount: 100000, rate: 4, name: 'x' }], idNumber: '123', name: 'x' });
    expect(JSON.stringify(r)).not.toMatch(/name|idNumber|123/);
  });
});

describe('pdfPageCount', () => {
  it('counts page objects but not the /Pages tree node', () => {
    const pdf = new TextEncoder().encode('%PDF-1.7 1 0 obj <</Type /Pages /Count 2>> 2 0 obj <</Type /Page>> 3 0 obj <</Type/Page /Parent 1 0 R>>');
    expect(pdfPageCount(pdf)).toBe(2);
  });
});

describe('sanitizeOfferScan', () => {
  it('keeps the linked/unlinked distinction, and leaves a missing term for the person to fill', () => {
    const tracks = [
      { type: 'prime', amount: 400000, rate: 4.15, years: 25 },
      { type: 'fixedLinked', amount: 300000.4, rate: 3.333 },
    ];
    expect(sanitizeOfferScan({ recognized: true, tracks })).toEqual({
      recognized: true,
      tracks: [{ type: 'prime', amount: 400000, rate: 4.15, years: 25 }, { type: 'fixedLinked', amount: 300000, rate: 3.33 }],
    });
  });
  it('drops unknown types and out-of-range numbers, and never invents an offer', () => {
    const none = { recognized: false, tracks: [] };
    expect(sanitizeOfferScan({ recognized: true, tracks: [{ type: 'fixed', amount: 400000, rate: 4 }, { type: 'prime', amount: 5, rate: 4 }, { type: 'prime', amount: 400000, rate: 90 }] })).toEqual(none);
    expect(sanitizeOfferScan(null)).toEqual(none);
    expect(sanitizeOfferScan({ recognized: false, tracks: [{ type: 'prime', amount: 400000, rate: 4 }] })).toEqual(none);
  });
});
