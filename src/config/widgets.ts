/**
 * Image widgets: PNGs other sites paste as one line of HTML (no iframe, no script), redrawn on every
 * build, so they follow each Bank of Israel decision and monthly refresh. Drawn in
 * src/pages/widgets/[file].png.ts, offered on /calculators/embed/.
 *
 * alt and credit name the data and the source, plainly. Keep it that way: Google's spam policy
 * lists keyword-stuffed links inside widgets as link spam.
 */
import { SITE } from './site';

export interface ImageWidget {
  file: string;
  lang: 'he' | 'en';
  name: string;
  alt: string;
  /** Page the image links to. */
  href: string;
  /** Display size; the PNG itself is twice as large. */
  width: number;
  height: number;
  who: string;
}

export const IMAGE_WIDGETS: ImageWidget[] = [
  { file: 'boi-rates-strip', lang: 'he', name: 'סרגל ריביות', alt: 'ריבית בנק ישראל, ריבית הפריים והריבית הממוצעת במשכנתא קבועה לא צמודה. תכל\'ס משכנתא, לפי נתוני בנק ישראל', href: '/ribit-mashkanta-hayom/', width: 600, height: 150, who: 'כתבות על ריבית ומשכנתאות, בלוגים ואתרי יועצים' },
  { file: 'boi-rates-chart', lang: 'he', name: 'גרף ריבית המשכנתא', alt: 'גרף: ריבית משכנתא ממוצעת לפי חודש, קבועה לא צמודה וקבועה צמודה. תכל\'ס משכנתא, לפי נתוני בנק ישראל', href: '/ribit-mashkanta-hayom/', width: 640, height: 360, who: 'כתבות כלכליות ומדריכים על מחזור' },
  { file: 'mas-rechisha-table', lang: 'he', name: 'טבלת מדרגות מס רכישה', alt: 'מדרגות מס רכישה לדירה יחידה ולדירה נוספת. תכל\'ס משכנתא, לפי נתוני רשות המסים', href: '/calculators/purchase-tax/', width: 600, height: 352, who: 'עורכי דין במקרקעין, מתווכים ושמאים' },
  { file: 'en-boi-rates-strip', lang: 'en', name: 'Israel mortgage rates strip', alt: 'Bank of Israel rate, prime rate and the average fixed non-linked mortgage rate in Israel. Tachles Mashkanta, from Bank of Israel data', href: '/en/mortgage-rates-israel/', width: 600, height: 150, who: 'aliyah blogs, English-language real-estate sites and mortgage articles' },
  { file: 'en-purchase-tax-table', lang: 'en', name: 'Israel purchase tax brackets', alt: 'Israel purchase tax (mas rechisha) brackets for a single home and for an additional home. Tachles Mashkanta, from Israel Tax Authority data', href: '/en/apartment-purchase-costs-israel/', width: 600, height: 352, who: 'law firms and realtors who work with olim and overseas buyers' },
];

export const widgetSnippet = (w: ImageWidget) =>
  `<a href="${SITE.url}${w.href}"><img src="${SITE.url}/widgets/${w.file}.png" alt="${w.alt.replace(/"/g, '&quot;')}" width="${w.width}" height="${w.height}" style="max-width:100%;height:auto" loading="lazy"></a>`;
