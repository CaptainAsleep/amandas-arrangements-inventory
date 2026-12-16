/**
 * Joining overlapping receipt photos (brief §2).
 *
 * Two different things look alike on a receipt read from several photos:
 *   1. the SAME printed line seen twice, at the bottom of one photo and the
 *      top of the next, because the photos overlap;
 *   2. two REAL purchases of the same thing, printed as two lines.
 * Only the first may be counted once. A matching item number is never enough
 * on its own: identical products are often scanned more than once.
 *
 * Each photo is read line by line (the reader is told not to remove repeats),
 * so the app can see where each reading came from. Where two neighboring photos
 * meet, the longest run of lines that ends one photo and starts the next, with
 * every field that both readings have agreeing, is the overlap. It is removed
 * automatically only with real evidence that it is the same paper:
 *   - the run has at least two different lines in the same order, or
 *   - a line is cut off by the edge of a photo (it continues in the next one).
 * Otherwise (a single line, or a run of identical lines) both readings are kept
 * and the pair is flagged for Amanda to decide: Count once or Keep both.
 * Nothing is dropped: a reading counted once is kept, marked, and restorable.
 */
import type { ReadLine } from './receiptReading';

/** Most lines one overlap between neighboring photos can repeat. */
export const MAX_OVERLAP = 8;

export type Verdict = 'same' | 'compatible' | 'different';

export interface Comparable {
  itemNumber: string;
  description: string;
  purchaseQty: number;
  regularPriceCents: number | null;
  actualPriceCents: number | null;
  lineDiscountCents: number | null;
  lineTotalCents: number | null;
  cutOff?: 'top' | 'bottom' | null;
}

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function amount(l: Comparable): number | null {
  if (l.lineTotalCents !== null) return l.lineTotalCents;
  if (l.actualPriceCents === null) return null;
  return l.actualPriceCents * l.purchaseQty - (l.lineDiscountCents ?? 0);
}

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

/** Same printed words, allowing a misread letter or two, or a line cut short. */
export function similarText(a: string, b: string, cut = false): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return true;
  if (x === y) return true;
  if (cut && (x.startsWith(y) || y.startsWith(x)) && Math.min(x.length, y.length) >= 3) return true;
  return editDistance(x, y) <= Math.max(1, Math.floor(Math.max(x.length, y.length) * 0.2));
}

/**
 * Could these two readings be the same printed line? Uses every field both
 * have: item number, description, quantity, regular and actual unit price,
 * discount and line total. Any field that disagrees makes them different.
 *   same       — item number, or description and amount, agree
 *   compatible — nothing disagrees, but there is little to go on (a cut-off line)
 */
export function compareLines(a: Comparable, b: Comparable): Verdict {
  const cut = Boolean(a.cutOff || b.cutOff);
  const skuA = norm(a.itemNumber);
  const skuB = norm(b.itemNumber);
  let sku = false;
  if (skuA && skuB) {
    if (skuA !== skuB) return 'different';
    sku = true;
  }
  const amtA = amount(a);
  const amtB = amount(b);
  let amt = false;
  if (amtA !== null && amtB !== null) {
    if (amtA !== amtB) return 'different';
    amt = true;
  }
  for (const k of ['actualPriceCents', 'regularPriceCents', 'lineDiscountCents'] as const) {
    if (a[k] !== null && b[k] !== null && a[k] !== b[k]) return 'different';
  }
  if (a.purchaseQty !== b.purchaseQty && !cut) return 'different';
  const descA = a.description.trim();
  const descB = b.description.trim();
  let desc = false;
  if (descA && descB) {
    desc = similarText(descA, descB, cut);
    if (!desc && !sku) return 'different';
  }
  if (sku && (amt || amtA === null || amtB === null) && (desc || !descA || !descB)) return 'same';
  if (desc && amt) return 'same';
  if (sku || desc || amt) return 'compatible';
  return 'different';
}

/** How much of a line was read: the more complete reading is the one to keep. */
function completeness(l: Comparable): number {
  return (
    [l.itemNumber, l.description].filter((x) => x && x.trim()).length +
    [l.regularPriceCents, l.actualPriceCents, l.lineTotalCents].filter((x) => x !== null).length -
    (l.cutOff ? 3 : 0)
  );
}

const identity = (l: Comparable) => `${norm(l.itemNumber)}|${norm(l.description)}|${l.purchaseQty}|${amount(l) ?? ''}`;

export interface SeamMatch {
  /** Lines shared by the two photos (0 = none found). */
  overlap: number;
  /** Strong enough to count the shared lines once without asking. */
  confident: boolean;
  /** Why, in a few words, for the review screen. */
  why: string;
}

/**
 * The overlap between the bottom of one photo (`upper`, top to bottom) and the
 * top of the next (`lower`). Only lines at the facing edges can be shared.
 */
export function matchSeam(upper: Comparable[], lower: Comparable[]): SeamMatch {
  for (let k = Math.min(MAX_OVERLAP, upper.length, lower.length); k > 0; k--) {
    const tail = upper.slice(upper.length - k);
    const head = lower.slice(0, k);
    const verdicts = tail.map((l, i) => compareLines(l, head[i]!));
    if (verdicts.some((v) => v === 'different') || !verdicts.includes('same')) continue;
    const distinct = new Set(head.map(identity)).size;
    const sames = verdicts.filter((v) => v === 'same').length;
    const edgeCut = upper[upper.length - 1]!.cutOff === 'bottom' || lower[0]!.cutOff === 'top';
    if (edgeCut) return { overlap: k, confident: true, why: 'a line cut off at the edge of one photo continues in the next' };
    if (k >= 2 && distinct >= 2 && sames >= 2)
      return { overlap: k, confident: true, why: `${k} lines appear in the same order at the bottom of one photo and the top of the next` };
    return {
      overlap: k,
      confident: false,
      why:
        k === 1
          ? 'one identical line ends one photo and starts the next: the same line photographed twice, or the same item bought twice'
          : `${k} identical lines end one photo and start the next: they may be repeats of the same lines, or separate purchases`,
    };
  }
  return { overlap: 0, confident: false, why: 'no shared line found' };
}

/** Where a joined line's other reading is: another reading in this batch, or a line already on the receipt. */
export type PairRef = { index: number; lineId?: undefined } | { lineId: string; index?: undefined };

export interface JoinedLine extends ReadLine {
  section: number | null;
  pos: number | null;
  /** Set when this reading may be the same printed line as another one. */
  pair: { other: PairRef; state: 'auto' | 'review'; seam: [number, number]; why: string } | null;
  /** This reading is the repeat that is counted once (kept, and can be restored). */
  excluded: boolean;
}

export interface Seam {
  /** Photo numbers, 1-based: `upper` ends where `lower` begins. 0 = the receipt as already saved. */
  upper: number;
  lower: number;
  overlap: number;
  confident: boolean;
  /** No shared line was found: a line may have been missed between these photos. */
  gap: boolean;
  /** A photo between them wasn't read, so nothing could be compared. */
  unread: boolean;
}

export interface JoinResult {
  lines: JoinedLine[];
  seams: Seam[];
}

export interface SectionLines {
  /** Photo number across the whole receipt, 1-based. */
  section: number;
  lines: ReadLine[];
}

/**
 * Joins per-photo readings into one list in printed order, marking overlap
 * pairs. `existing` is the end of the receipt as already saved (for pages
 * added later): its last lines are compared with the first new photo, and a
 * repeat of an existing line is always the new reading.
 */
export function joinSections(sections: SectionLines[], existing: { id: string; line: Comparable }[] = []): JoinResult {
  const sorted = [...sections].sort((a, b) => a.section - b.section);
  const out: JoinedLine[] = [];
  const seams: Seam[] = [];
  /** The last photo that had lines: what the next one is compared with. */
  let prev: { section: number; start: number; end: number } | null = null;
  let prevExisting = existing.length > 0;

  for (const s of sorted) {
    const start = out.length;
    s.lines.forEach((l, i) => out.push({ ...l, section: s.section, pos: i + 1, pair: null, excluded: false }));
    const mine = out.slice(start);
    if (!mine.length) continue;

    if (prevExisting) {
      const upper = existing.map((e) => e.line);
      const m = matchSeam(upper, mine);
      seams.push({ upper: 0, lower: s.section, overlap: m.overlap, confident: m.confident, gap: m.overlap === 0, unread: false });
      for (let i = 0; i < m.overlap; i++) {
        const ex = existing[existing.length - m.overlap + i]!;
        const line = out[start + i]!;
        line.pair = { other: { lineId: ex.id }, state: m.confident ? 'auto' : 'review', seam: [0, s.section], why: m.why };
        line.excluded = m.confident;
      }
      prevExisting = false;
    } else if (prev) {
      const from = prev.section;
      const unread = Array.from({ length: s.section - from - 1 }, (_, i) => from + 1 + i).some((n) => !sorted.some((x) => x.section === n));
      if (unread) {
        seams.push({ upper: prev.section, lower: s.section, overlap: 0, confident: false, gap: false, unread: true });
      } else {
        const upper = out.slice(prev.start, prev.end);
        const m = matchSeam(upper, mine);
        seams.push({ upper: prev.section, lower: s.section, overlap: m.overlap, confident: m.confident, gap: m.overlap === 0, unread: false });
        for (let i = 0; i < m.overlap; i++) {
          const ai = prev.end - m.overlap + i;
          const bi = start + i;
          const a = out[ai]!;
          const b = out[bi]!;
          const seam: [number, number] = [prev.section, s.section];
          a.pair = { other: { index: bi }, state: m.confident ? 'auto' : 'review', seam, why: m.why };
          b.pair = { other: { index: ai }, state: m.confident ? 'auto' : 'review', seam, why: m.why };
          if (m.confident) {
            // Keep the fuller reading; a cut-off line read half is the one to set aside.
            if (completeness(a) > completeness(b) || completeness(a) === completeness(b)) b.excluded = true;
            else a.excluded = true;
          }
        }
      }
    }
    prev = { section: s.section, start, end: out.length };
  }
  return { lines: out, seams };
}

/**
 * Splits what the reader returned for one request into its photos. `first` is
 * the receipt-wide number of the request's first photo and `count` how many it
 * had. A line without a usable photo number stays with the line before it.
 */
export function bySection(items: ReadLine[], first: number, count: number): SectionLines[] {
  const map = new Map<number, ReadLine[]>();
  for (let i = 0; i < count; i++) map.set(first + i, []);
  let cur = first;
  for (const it of items) {
    if (it.section && it.section >= 1 && it.section <= count) cur = first + it.section - 1;
    map.get(cur)!.push(it);
  }
  return [...map.entries()].map(([section, lines]) => ({ section, lines }));
}
