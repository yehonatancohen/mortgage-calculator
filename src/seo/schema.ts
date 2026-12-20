/** schema.org JSON-LD builders. All URLs are absolute, built from SITE.url. */
import { SITE } from '../config/site';

export interface Crumb {
  name: string;
  path: string;
}

const abs = (path: string) => new URL(path, SITE.url).href;
const orgId = () => abs('/#organization');

/** Dataset license + creator, written out in full: Google flags a bare '@id' creator as missing. */
export const datasetCredit = () => ({
  license: abs('/terms/'),
  creator: { '@type': 'Organization', '@id': orgId(), name: SITE.brand, url: abs('/') },
});

export const organizationLd = () => ({
  '@context': 'https://schema.org',
  '@type': 'Organization',
  '@id': orgId(),
  name: SITE.brand,
  url: abs('/'),
  logo: abs('/icon-512.png'),
  description: SITE.tagline,
  contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', url: abs(SITE.contactPath) },
});

export const websiteLd = () => ({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  '@id': abs('/#website'),
  name: SITE.brand,
  url: abs('/'),
  inLanguage: 'he-IL',
  publisher: { '@id': orgId() },
});

export const breadcrumbLd = (crumbs: Crumb[]) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: abs(c.path) })),
});

export const webApplicationLd = (o: { name: string; description: string; path: string; dateModified: string }) => ({
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: o.name,
  description: o.description,
  url: abs(o.path),
  applicationCategory: 'FinanceApplication',
  operatingSystem: 'Any',
  inLanguage: 'he-IL',
  isAccessibleForFree: true,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'ILS' },
  dateModified: o.dateModified,
  publisher: { '@id': orgId() },
});

export const faqLd = (items: { q: string; a: string }[]) => ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: items.map((i) => ({ '@type': 'Question', name: i.q, acceptedAnswer: { '@type': 'Answer', text: i.a } })),
});

export const articleLd = (o: { headline: string; description: string; path: string; datePublished: string; dateModified: string }) => ({
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: o.headline,
  description: o.description,
  url: abs(o.path),
  mainEntityOfPage: abs(o.path),
  inLanguage: 'he-IL',
  datePublished: o.datePublished,
  dateModified: o.dateModified,
  publisher: { '@id': orgId() },
});

export const datasetLd = (o: { name: string; description: string; path: string; dateModified: string; temporalCoverage: string; sourceUrl: string; variables: string[] }) => ({
  '@context': 'https://schema.org',
  '@type': 'Dataset',
  name: o.name,
  description: o.description,
  url: abs(o.path),
  inLanguage: 'he-IL',
  dateModified: o.dateModified,
  temporalCoverage: o.temporalCoverage,
  isBasedOn: o.sourceUrl,
  variableMeasured: o.variables,
  ...datasetCredit(),
  isAccessibleForFree: true,
});

export const itemListLd = (name: string, items: { name: string; path: string }[]) => ({
  '@context': 'https://schema.org',
  '@type': 'ItemList',
  name,
  itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, url: abs(it.path) })),
});

export const aboutPageLd = (o: { name: string; description: string; path: string; dateModified: string }) => ({
  '@context': 'https://schema.org',
  '@type': 'AboutPage',
  name: o.name,
  description: o.description,
  url: abs(o.path),
  inLanguage: 'he-IL',
  dateModified: o.dateModified,
  about: { '@id': orgId() },
});
