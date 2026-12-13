/** GET /s/offer.png?a=…&b=…&i=…: the preview image of a shared offer comparison (see /s/offer/). */
import type { APIRoute } from 'astro';
import { offersFromQuery } from '../../../lib/mortgage';
import { offerAverages } from '../../../lib/data';
import { offerImage } from '../../server/offerOg';
import { summarizeOffers, withAverage } from '../../ui/offerView';

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const parsed = offersFromQuery(url.searchParams);
  const state = parsed && withAverage(parsed, offerAverages);
  const summary = state && summarizeOffers(state);
  if (!state || !summary?.complete) return new Response(null, { status: 302, headers: { location: '/og/calculators/offer-compare.png' } });
  return new Response((await offerImage(state, summary)) as BodyInit, {
    headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' },
  });
};
