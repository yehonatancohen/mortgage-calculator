/**
 * Words and numbers for an offer comparison, shared by the calculator page, the share link's
 * preview text (/s/offer/) and its image (/s/offer.png), so all three always agree.
 */
import { averageOffer, evaluateOffer, formatILS, type OfferResult, type OfferState, type OfferTrackType } from '../../lib/mortgage';

export interface OfferSummary {
  a: OfferResult;
  b: OfferResult;
  complete: boolean;
  sameAmount: boolean;
  /** B minus A, whole shekels. Positive = A costs less over the whole term. */
  totalGap: number;
  firstGap: number;
}

/** Fills in the average offer when the state compares with the market. */
export const withAverage = (s: OfferState, avg: Record<OfferTrackType, number>): OfferState => (s.market ? { ...s, b: averageOffer(s.a, avg) } : s);

export function summarizeOffers(s: OfferState): OfferSummary {
  const a = evaluateOffer(s.a, s.inflation);
  const b = evaluateOffer(s.b, s.inflation);
  return {
    a,
    b,
    complete: a.amount > 0 && b.amount > 0,
    sameAmount: Math.abs(a.amount - b.amount) < 1,
    totalGap: Math.round(b.totalPaid) - Math.round(a.totalPaid),
    firstGap: Math.round(b.firstPayment) - Math.round(a.firstPayment),
  };
}

export function offerVerdict(v: OfferSummary, market = false): string {
  if (!v.complete) return market ? 'מלאו לפחות מסלול אחד בהצעה שלכם.' : 'מלאו לפחות מסלול אחד בכל הצעה.';
  const total = formatILS(Math.abs(v.totalGap));
  const first = formatILS(Math.abs(v.firstGap));
  if (market) {
    if (v.totalGap === 0 && v.firstGap === 0) return 'ההצעה שלכם בדיוק כמו הממוצע.';
    // Higher rates on some tracks and lower on others can split the two measures.
    if (v.totalGap >= 0 === v.firstGap >= 0) {
      const dir = v.totalGap > 0 || v.firstGap > 0 ? 'זולה' : 'יקרה';
      return `ההצעה שלכם ${dir} מהממוצע: ${total} בסך התשלומים ו־${first} בהחזר הראשון.`;
    }
    return `ההצעה שלכם ${v.totalGap > 0 ? 'זולה' : 'יקרה'} מהממוצע ב־${total} בסך התשלומים, אבל ההחזר הראשון ${v.firstGap > 0 ? 'נמוך' : 'גבוה'} ממנו ב־${first}.`;
  }
  const warn = v.sameAmount ? '' : 'שימו לב: סכומי ההלוואה שונים, אז ההשוואה לא מדויקת. ';
  if (v.totalGap === 0 && v.firstGap === 0) return `${warn}שתי ההצעות עולות אותו דבר.`;
  const cheaper = v.totalGap >= 0 ? 'א' : 'ב';
  const lowerFirst = v.firstGap >= 0 ? 'א' : 'ב';
  return (
    warn +
    (cheaper === lowerFirst
      ? `הצעה ${cheaper} זולה יותר בשני המדדים: ${total} פחות בסך התשלומים ו־${first} פחות בהחזר הראשון.`
      : `הצעה ${lowerFirst} מתחילה בהחזר נמוך יותר ב־${first}, אבל הצעה ${cheaper} זולה יותר בסך התשלומים ב־${total}.`)
  );
}

/** Title + description of the link preview in WhatsApp and Facebook. */
export function offerPreview(s: OfferState, v: OfferSummary): { title: string; description: string } {
  const fallback = {
    title: 'השוואת הצעות משכנתא',
    description: 'מזינים את המסלולים של כל הצעה ורואים את ההחזר הראשון ואת סך התשלומים. בלי להשאיר פרטים.',
  };
  if (!v.complete) return fallback;
  const gap = formatILS(Math.abs(v.totalGap));
  const title = !v.sameAmount
    ? 'השוואה בין שתי הצעות משכנתא'
    : v.totalGap === 0
      ? s.market ? 'הצעת משכנתא בדיוק בממוצע' : 'שתי הצעות משכנתא, אותו סך תשלומים'
      : s.market
        ? `הצעת משכנתא ${v.totalGap > 0 ? 'זולה' : 'יקרה'} מהממוצע ב־${gap} בסך התשלומים`
        : `הצעה ${v.totalGap > 0 ? 'א' : 'ב'} זולה יותר ב־${gap} בסך התשלומים`;
  const other = s.market ? 'בממוצע בנק ישראל' : 'בהצעה ב';
  const mine = s.market ? 'בהצעה' : 'בהצעה א';
  const infl = v.a.linkedShare > 0 || v.b.linkedShare > 0 ? ` בהנחת אינפלציה של ${s.inflation}% בשנה.` : '';
  return {
    title,
    description: `החזר ראשון: ${formatILS(Math.round(v.a.firstPayment))} ${mine}, ${formatILS(Math.round(v.b.firstPayment))} ${other}. סך התשלומים: ${formatILS(Math.round(v.a.totalPaid))} מול ${formatILS(Math.round(v.b.totalPaid))}.${infl} המידע כללי ואינו ייעוץ משכנתאות.`,
  };
}
