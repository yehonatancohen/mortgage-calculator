/**
 * "Photograph your report" for the refinance calculator: shrinks a photo in the browser, sends it
 * to POST /api/scan/ (src/pages/api/scan.ts) and hands back the numbers. PDFs go as they are.
 * Re-encoding the photo through a canvas also strips its EXIF data (location, device).
 */
import type { OfferTrack } from '../../lib/mortgage';
import type { TrackState } from '../ui/refinanceView';

export interface ScanResult {
  tracks: TrackState[];
  balance?: number;
  payment?: number;
  years?: number;
  reportedFee?: number;
}
export interface OfferScanResult {
  tracks: (Omit<OfferTrack, 'years'> & { years?: number })[];
}
export type ScanOutcome<T = ScanResult> = { ok: true; result: T } | { ok: false; reason: string };

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_SIDE = 2000;

async function shrinkImage(file: File): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  } catch {
    return null; // a format this browser can't decode (e.g. HEIC outside Safari)
  }
}

export const scanFile = (file: File) => upload<ScanResult>(file, '/api/scan/');
/** A bank's offer, for the offer comparison. */
export const scanOfferFile = (file: File) => upload<OfferScanResult>(file, '/api/scan/?kind=offer');

async function upload<T>(file: File, url: string): Promise<ScanOutcome<T>> {
  let body: Blob | null;
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) body = file;
  else if (file.type.startsWith('image/') || file.type === '') body = await shrinkImage(file);
  else return { ok: false, reason: 'bad_type' };
  if (!body) return { ok: false, reason: 'bad_type' };
  if (body === file && file.size > 3 * 1024 * 1024) return { ok: false, reason: 'too_large' };
  if (body.size > MAX_BYTES) return { ok: false, reason: 'too_large' };
  try {
    const res = await fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/octet-stream' } });
    const data = (await res.json()) as ScanOutcome<T>;
    return data && typeof data === 'object' && 'ok' in data ? data : { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

export const SCAN_ERRORS: Record<string, string> = {
  not_recognized: 'לא זיהינו בקובץ דוח משכנתא. נסו צילום חד יותר של דוח היתרות, או מלאו את המספרים בעצמכם.',
  rate_limited: 'הגעתם למספר הסריקות המרבי לעכשיו. אפשר למלא את המספרים בעצמכם, או לנסות שוב בעוד שעה.',
  busy: 'הסריקה לא זמינה כרגע. אפשר למלא את המספרים בעצמכם.',
  too_large: 'הקובץ גדול מדי. אפשר תמונה, או PDF של עד 3MB ועד 6 עמודים.',
  bad_type: 'אפשר להעלות תמונה (JPG או PNG) או קובץ PDF.',
  network: 'אין חיבור כרגע. נסו שוב בעוד רגע.',
};
export const SCAN_FALLBACK_ERROR = 'משהו השתבש בקריאת הדוח. נסו שוב, או מלאו את המספרים בעצמכם.';
