/** The image widgets listed in src/config/widgets.ts, rendered at build time from data/*.json. */
import type { APIRoute, GetStaticPaths } from 'astro';
import { IMAGE_WIDGETS, type ImageWidget } from '../../config/widgets';
import { SITE } from '../../config/site';
import { datasets, purchaseTaxBrackets, ratesHistory } from '../../../lib/data';
import { formatILS, formatPercent, type TaxBracket } from '../../../lib/mortgage';
import { esc, loadLogo, renderPng } from '../../seo/renderPng';
import { hebrewMonth } from '../../ui/dates';

export const getStaticPaths: GetStaticPaths = () => IMAGE_WIDGETS.map((w) => ({ params: { file: w.file }, props: { w } }));

const INK = '#171f25', MUTED = '#4a545a', LINE = '#d3dade', SOFT = '#f3f6f8', ACCENT = '#005971', LINKED = '#b45f06';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym: string, en: boolean) => (en ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : hebrewMonth(ym));
const dmy = (iso: string) => iso.split('-').map(Number).reverse().join('.');

interface TextOpts { size?: number; bold?: boolean; fill?: string; anchor?: 'start' | 'middle' | 'end' }
const text = (s: string, x: number, y: number, { size = 14, bold = false, fill = INK, anchor = 'start' }: TextOpts = {}) =>
  `<text x="${x}" y="${y}" font-family="Heebo" font-size="${size}" font-weight="${bold ? 700 : 400}" text-anchor="${anchor}" fill="${fill}">${esc(s)}</text>`;

/** Card, title on the reading side, brand on the other, source line at the bottom. */
function frame(w: ImageWidget, title: string, source: string, body: string) {
  const en = w.lang === 'en';
  const { width: W, height: H } = w;
  const near = en ? 20 : W - 20, far = en ? W - 20 : 20;
  const a = (en ? 'start' : 'end') as 'start' | 'end', b = (en ? 'end' : 'start') as 'start' | 'end';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="10" fill="#fff" stroke="${LINE}"/>
    ${text(title, near, 31, { size: 16, bold: true, anchor: a })}
    <image x="${en ? W - 20 - 25 : 20}" y="13" width="25" height="22" href="${loadLogo()}"/>
    ${text(en ? 'Tachles Mashkanta' : SITE.brand, en ? W - 52 : 52, 30, { size: 13, bold: true, anchor: b })}
    ${body}
    ${text(source, near, H - 13, { size: 11.5, fill: MUTED, anchor: a })}
    ${text(SITE.domain, far, H - 13, { size: 11.5, fill: MUTED, anchor: b })}
  </svg>`;
}

const r = datasets.rates;
const prime = Math.round((r.policyRate.value + 1.5) * 100) / 100;

function strip(w: ImageWidget) {
  const en = w.lang === 'en';
  const period = monthName(String(r.period.value), en);
  const cells = [
    { label: en ? 'Bank of Israel rate' : 'ריבית בנק ישראל', value: r.policyRate.value, note: en ? `since ${dmy(r.policyRate.decided)}` : dmy(r.policyRate.decided) },
    { label: en ? 'Prime rate' : 'ריבית הפריים', value: prime, note: en ? 'BOI rate + 1.5' : '' },
    { label: en ? 'Fixed, non-linked (avg.)' : 'קבועה לא צמודה, ממוצע', value: r.tracks.fixedUnlinked.value, note: period },
  ];
  cells[0]!.note = en ? `decision of ${dmy(r.policyRate.decided)}` : `החלטה מיום ${dmy(r.policyRate.decided)}`;
  cells[1]!.note = en ? 'BOI rate + 1.5 points' : 'ריבית בנק ישראל ועוד 1.5';
  const cw = (w.width - 40) / 3;
  const body = cells.map((c, i) => {
    const x = 20 + (en ? i : 2 - i) * cw + cw / 2;
    return text(c.label, x, 62, { size: 13, fill: MUTED, anchor: 'middle' }) + text(formatPercent(c.value / 100), x, 93, { size: 27, bold: true, fill: ACCENT, anchor: 'middle' }) + text(c.note, x, 112, { size: 11, fill: MUTED, anchor: 'middle' });
  }).join('');
  return frame(w, en ? 'Mortgage rates in Israel' : 'ריבית המשכנתא היום', en ? 'Source: Bank of Israel' : 'מקור: בנק ישראל', body);
}

function chart(w: ImageWidget) {
  const fu = ratesHistory.series.fixedUnlinked.points, fl = ratesHistory.series.fixedLinked.points;
  const last = fu.length - 1;
  const L = 48, R = 20, T = 82, B = 56;
  const all = [...fu, ...fl].map((p) => p.value);
  const lo = Math.floor(Math.min(...all)), hi = Math.ceil(Math.max(...all));
  const x = (i: number) => L + (i / last) * (w.width - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (w.height - T - B);
  const line = (pts: { value: number }[]) => pts.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const legend = (right: number, color: string, label: string, dash: string) =>
    `<line x1="${right - 22}" x2="${right}" y1="55" y2="55" stroke="${color}" stroke-width="3"${dash}/>` + text(label, right - 29, 60, { size: 13, anchor: 'end' });
  const body = [
    legend(w.width - 20, ACCENT, 'קבועה לא צמודה', ''),
    text(formatPercent(fu[last]!.value / 100), w.width - 165, 60, { size: 13, bold: true, fill: ACCENT, anchor: 'end' }),
    legend(w.width - 250, LINKED, 'קבועה צמודה', ' stroke-dasharray="6 4"'),
    text(formatPercent(fl[last]!.value / 100), w.width - 373, 60, { size: 13, bold: true, fill: LINKED, anchor: 'end' }),
    ...Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).map((g) => `<line x1="${L}" x2="${w.width - R}" y1="${y(g)}" y2="${y(g)}" stroke="${LINE}"/>` + text(`${g}%`, L - 8, y(g) + 4, { size: 12, fill: MUTED, anchor: 'end' })),
    ...fu.map((p, i) => (p.period.endsWith('-01') ? text(p.period.slice(0, 4), x(i), w.height - B + 18, { size: 12, fill: MUTED, anchor: i ? 'middle' : 'start' }) : '')),
    `<polyline points="${line(fl)}" fill="none" stroke="${LINKED}" stroke-width="2" stroke-dasharray="6 4" stroke-linejoin="round"/>`,
    `<polyline points="${line(fu)}" fill="none" stroke="${ACCENT}" stroke-width="2.5" stroke-linejoin="round"/>`,
  ].join('');
  return frame(w, `ריבית משכנתא ממוצעת עד ${hebrewMonth(fu[last]!.period)}`, 'מקור: בנק ישראל, הלוואות חדשות לדיור', body);
}

function taxTable(w: ImageWidget) {
  const en = w.lang === 'en';
  const near = en ? 20 : w.width - 20;
  const a = en ? 'start' : 'end', b = en ? 'end' : 'start';
  const far = en ? w.width - 20 : 20;
  let y = 48;
  const rows = (title: string, note: string, brackets: TaxBracket[]) => {
    let from = 0;
    let out = `<rect x="1" y="${y}" width="${w.width - 2}" height="28" fill="${SOFT}"/>` + text(title, near, y + 19, { size: 14, bold: true, anchor: a }) + text(note, far, y + 19, { size: 11.5, fill: MUTED, anchor: b });
    y += 28;
    for (const br of brackets) {
      // The range is numbers only, so it reads left to right in both languages.
      const label = br.upTo === null ? (en ? 'Above' : 'מעל') : from === 0 ? (en ? 'Up to' : 'עד') : '';
      const amount = br.upTo === null ? formatILS(from) : from === 0 ? formatILS(br.upTo) : `${formatILS(from)} – ${formatILS(br.upTo)}`;
      const gap = label ? (en ? (br.upTo === null ? 45 : 41) : br.upTo === null ? 30 : 23) : 0;
      out += (label ? text(label, near, y + 20, { anchor: a }) : '') + text(amount, near + (en ? gap : -gap), y + 20, { anchor: a }) + text(formatPercent(br.rate, br.rate * 100 % 1 ? 1 : 0), far, y + 20, { bold: true, fill: ACCENT, anchor: b });
      y += 29;
      out += `<line x1="20" x2="${w.width - 20}" y1="${y}" y2="${y}" stroke="${LINE}"/>`;
      from = br.upTo ?? from;
    }
    y += 4;
    return out;
  };
  const until = dmy(datasets.purchaseTax.additionalHome.validUntil.value);
  const body =
    rows(en ? 'Single home (Israeli resident)' : 'דירה יחידה (תושב ישראל)', en ? `in force since ${dmy(purchaseTaxBrackets.validFrom)}` : `בתוקף מיום ${dmy(purchaseTaxBrackets.validFrom)}`, purchaseTaxBrackets.singleHome) +
    rows(en ? 'Additional home' : 'דירה נוספת', en ? `temporary order until ${until}` : `הוראת שעה עד ${until}`, purchaseTaxBrackets.additionalHome);
  return frame(w, en ? 'Purchase tax brackets in Israel' : 'מדרגות מס רכישה', en ? 'Source: Israel Tax Authority' : 'מקור: רשות המסים', body);
}

const DRAW: Record<string, (w: ImageWidget) => string> = {
  'boi-rates-strip': strip,
  'boi-rates-chart': chart,
  'mas-rechisha-table': taxTable,
  'en-boi-rates-strip': strip,
  'en-purchase-tax-table': taxTable,
};

export const GET: APIRoute = ({ props }) => {
  const w = props.w as ImageWidget;
  return renderPng(DRAW[w.file]!(w), w.width * 2);
};
