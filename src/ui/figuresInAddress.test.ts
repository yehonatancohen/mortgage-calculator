import { describe, expect, it } from 'vitest';
import { GET } from '../pages/s/offer';
import { paramsFromState, stateFromParams, withoutStateParams, type RefiState } from './refinanceView';

const state: RefiState = { balance: 1234000, payment: 7891, years: 20, taken: 'since2023', hasFixed: 'no', goal: 'lower', reportedFee: 4321 };
const bounds = { balance: [1, 1e7], payment: [1, 1e6], years: [1, 40] } as Parameters<typeof stateFromParams>[2];

describe('typed figures stay out of the address', () => {
  it('removes every key the calculator writes, and nothing else', () => {
    expect(withoutStateParams(`?${paramsFromState(state, 'result')}`)).toBe('');
    expect(withoutStateParams(`?utm_source=x&${paramsFromState(state, 'result')}&utm_campaign=c&gclid=G`)).toBe('?utm_source=x&utm_campaign=c&gclid=G');
    expect(withoutStateParams('')).toBe('');
  });
  it('still reads a shared refinance link', () => {
    const defaults = { ...state, balance: 1, payment: 1, years: 1 };
    expect(stateFromParams(paramsFromState(state, 'result'), defaults, bounds)).toEqual(state);
  });
  it('the shared offer page does not pass its query on as a referrer', async () => {
    const url = new URL('https://x.test/s/offer/?a=1-1234567-4.37-25&b=1-1234567-5-25&i=2&utm_campaign=c');
    const res = await GET({ url } as Parameters<typeof GET>[0]);
    expect(res.headers.get('referrer-policy')).toBe('strict-origin');
    expect(await res.text()).toContain('utm_campaign=c');
  });
});
