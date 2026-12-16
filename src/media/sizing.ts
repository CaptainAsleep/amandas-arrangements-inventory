/** Pure helpers for image sizing and storage paths (unit-tested). */

export const PREVIEW_MAX = 1600;
export const THUMB_MAX = 400;
export const PREVIEW_QUALITY = 0.85;
export const THUMB_QUALITY = 0.8;
/** Receipt reading: enough pixels for small print on a long receipt, small enough to send several sections. */
export const READING_MAX = 4096;
export const READING_MAX_PIXELS = 12_600_000; // a 12 MP phone photo (12.19 MP) goes as is
export const READING_QUALITY = 0.88;

/**
 * All the photos of one reading together stay under this many pixels, so a
 * 10-section receipt is a request a phone can send in reasonable time.
 * Up to 4 sections still go at full 12 MP; 10 sections go at about 5 MP each,
 * still far more than receipt text needs.
 */
export const READING_TOTAL_PIXELS = 50_400_000;

/**
 * Google refuses a reading request over 20 MB, and photos travel as base64
 * (a third larger). The photos of one reading together stay under this, which
 * leaves room for the encoding and the instructions.
 */
export const READING_BUDGET_BYTES = 13_500_000;

/**
 * How much to scale each photo's pixel cap so photos totalling `bytes` fit the
 * budget, with a margin (JPEG size tracks pixel count only roughly). 1 = fits.
 */
export function budgetScale(bytes: number, budget = READING_BUDGET_BYTES): number {
  if (bytes <= budget) return 1;
  return Math.max(0.05, (budget / bytes) * 0.85);
}

/** Pixel cap per photo when `sections` photos are read together. */
export function readingPixelsFor(sections: number): number {
  return Math.min(READING_MAX_PIXELS, Math.floor(READING_TOTAL_PIXELS / Math.max(1, sections)));
}

/** Size of the image sent for reading: long edge ≤ 4096 and ≤ 12 MP (less when many are read together), never enlarging. */
export function readingSize(w: number, h: number, maxPixels = READING_MAX_PIXELS): { width: number; height: number } {
  const edge = fitWithin(w, h, READING_MAX);
  const px = edge.width * edge.height;
  if (px <= maxPixels) return edge;
  const k = Math.sqrt(maxPixels / px);
  return { width: Math.max(1, Math.floor(edge.width * k)), height: Math.max(1, Math.floor(edge.height * k)) };
}

/** Scale (w, h) to fit inside max×max, never enlarging. */
export function fitWithin(w: number, h: number, max: number): { width: number; height: number } {
  if (w <= 0 || h <= 0) throw new Error('Image has no size.');
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export type PhotoTargetKind = 'product' | 'location' | 'reserve' | 'receipt';

export interface PhotoTarget {
  kind: PhotoTargetKind;
  /** Document id the photo belongs to. */
  docId: string;
  /** Receipts only: filing info (R01: filed by date and retailer). */
  receipt?: { date: string; retailer: string };
}

const AREA: Record<PhotoTargetKind, string> = {
  product: 'products',
  location: 'locations',
  reserve: 'reserves',
  receipt: 'receipts',
};

function slugPart(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'unknown'
  );
}

/**
 * Folder for one stored file set. Receipts are filed by year, month, date and
 * retailer so the archive is readable even outside the app:
 *   receipts/2026/11/2026-11-28_hobby-lobby_<receiptId>/<fileId>/original.jpg
 */
export function photoFolder(target: PhotoTarget, fileId: string): string {
  if (target.kind === 'receipt') {
    const date = target.receipt?.date && /^\d{4}-\d{2}-\d{2}$/.test(target.receipt.date) ? target.receipt.date : 'undated';
    const [y, m] = date === 'undated' ? ['undated', 'undated'] : date.split('-');
    return `receipts/${y}/${m}/${date}_${slugPart(target.receipt?.retailer ?? '')}_${target.docId}/${fileId}`;
  }
  return `${AREA[target.kind]}/${target.docId}/${fileId}`;
}

export function extensionFor(contentType: string): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/heic': 'heic',
    'image/heif': 'heif',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
  };
  return map[contentType] ?? 'bin';
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
