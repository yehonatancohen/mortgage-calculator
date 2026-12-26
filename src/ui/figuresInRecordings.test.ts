import { describe, expect, it } from 'vitest';

// Masking in the built pages is checked by scripts/seo-check.mjs. This covers what masking cannot:
// attributes, which analytics recordings copy as they are.
const sources = Object.entries(import.meta.glob<string>(['../**/*.{ts,astro}', '!../**/*.test.ts'], { query: '?raw', import: 'default', eager: true }));

describe('typed figures stay out of attributes', () => {
  it('figure-dependent CSS variables go through setPrivateVar', () => {
    // --value is the count of answered questions, not a figure.
    const direct = sources.filter(([f, code]) => !f.includes('/admin/') && !f.endsWith('/recording.ts') && /style\.setProperty\((?!'--value')/.test(code));
    expect(sources.length).toBeGreaterThan(50);
    expect(direct.map(([f]) => f)).toEqual([]);
  });
  it('a slider beside a text field gets no aria-valuetext', () => {
    const fields = sources.find(([f]) => f.endsWith('/scripts/fields.ts'));
    expect(fields?.[1]).toMatch(/if \(!text\) range\.setAttribute\('aria-valuetext'/);
  });
});
