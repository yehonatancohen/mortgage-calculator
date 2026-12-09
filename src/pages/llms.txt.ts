/**
 * llms.txt (https://llmstxt.org): a plain-markdown map of the site for AI assistants,
 * with the current key figures and where they come from.
 */
import type { APIRoute } from 'astro';
import { SITE } from '../config/site';
import { allPages } from '../seo/pages';
import { benchmarkRate, datasets, limits } from '../../lib/data';
import { formatPercent } from '../../lib/mortgage';
import { hebrewMonth } from '../ui/dates';

export const GET: APIRoute = async () => {
  const pages = (await allPages()).filter((p) => p.index);
  const abs = (p: string) => new URL(p, SITE.url).href;
  const section = (name: string, s: string) => {
    const items = pages.filter((p) => p.section === s);
    return items.length ? `## ${name}\n\n${items.map((p) => `- [${p.title}](${abs(p.path)}): ${p.description}`).join('\n')}\n` : '';
  };
  const r = datasets.rates;
  const policy = r.policyRate;
  const prime = (policy.value + 1.5) / 100;
  const period = hebrewMonth(String(r.period.value));
  const rateLines = Object.values(r.tracks)
    .map((t) => `- ${t.label}: ${formatPercent(t.value / 100)}`)
    .join('\n');

  const body = `# ${SITE.brand}

> ${SITE.tagline} המחשבונים: מחזור משכנתא (כולל סריקת דוח יתרות מצילום/PDF), השוואת הצעות משכנתא, פירעון חלקי, הצמדה למדד, כמה משכנתא אפשר לקבל, הון עצמי ועלויות רכישה, החזר חודשי, עמלת פירעון מוקדם, מס רכישה ולוח סילוקין. כל תוצאה היא הערכה עם הנחות מפורטות, ולא ייעוץ פיננסי.

Language: Hebrew (he-IL) + English reference pages (en). Currency: ILS (₪). Rates are nominal annual, compounded monthly.

## Key figures (${period})

Source: Bank of Israel Monetary Committee (${policy.source}, decided ${policy.decided}, next decision ${policy.nextDecision}) and Supervisor of Banks average rates on new housing loans (${r.tracks.prime.source}, updated ${r.tracks.prime.lastUpdated}).

- Bank of Israel policy rate: ${formatPercent(policy.value / 100)}
- Prime rate (BOI + 1.5%): ${formatPercent(prime)}
${rateLines}
- Typical unlinked mix (benchmark used by the refinance calculator): ${formatPercent(benchmarkRate())}
- Max LTV (Directive 329): first home ${formatPercent(limits.maxLtv.firstHome, 0)}, replacement ${formatPercent(limits.maxLtv.replacementHome, 0)}, additional/investment ${formatPercent(limits.maxLtv.additionalHome, 0)}

Methodology and every assumption: ${abs('/methodology/')}
How the site is funded (advisor referral fees): ${abs('/how-we-make-money/')}

${section('Calculators', 'calculator')}
${section('Data', 'data')}
${section('English reference pages (for Israeli mortgages)', 'english')}
${section('Questions and answers', 'question')}
${section('Guides', 'guide')}
${section('Refinance by bank', 'bank')}
${section('About', 'info')}`;

  return new Response(body.replace(/\n{3,}/g, '\n\n'), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
};
