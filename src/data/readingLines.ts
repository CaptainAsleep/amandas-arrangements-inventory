/**
 * Turns a joined reading (media/overlap) into receipt lines to save: every
 * reading becomes a line, with the photo it came from, and overlap pairs name
 * each other. A repeat counted once is saved too, set aside (excluded), so it
 * can be compared with its photo and restored (brief §2).
 */
import type { JoinResult } from '../media/overlap';
import type { ReadingMeta } from '../domain/reconcile';
import type { LineOverlap, ReceiptLine } from '../domain/receipts';
import type { ReadLineInput } from './receiptOps';

export interface LinesFromJoin {
  lines: ReadLineInput[];
  /** Lines already on the receipt that pair with a new reading. */
  touch: { lineId: string; patch: Partial<ReceiptLine> }[];
}

export function linesFromJoin(
  join: JoinResult,
  opts: {
    newId: () => string;
    /** The stored receipt page for a photo number (as numbered in this reading). */
    fileIdFor: (section: number | null) => string | null;
    /** Added to photo numbers: pages read later continue the receipt's numbering. */
    sectionOffset?: number;
  },
): LinesFromJoin {
  const off = opts.sectionOffset ?? 0;
  const ids = join.lines.map(() => opts.newId());
  const touch: LinesFromJoin['touch'] = [];
  const shift = (n: number) => (n === 0 ? 0 : n + off);
  const lines = join.lines.map((l, i): ReadLineInput => {
    const { section, pos, cutOff, mark, pair, excluded, ...printed } = l;
    let overlap: LineOverlap | null = null;
    if (pair) {
      const otherLineId = pair.other.index !== undefined ? ids[pair.other.index]! : pair.other.lineId!;
      overlap = { otherLineId, state: pair.state, seam: [shift(pair.seam[0]), shift(pair.seam[1])], why: pair.why };
      if (pair.other.lineId) {
        touch.push({ lineId: pair.other.lineId, patch: { overlap: { ...overlap, otherLineId: ids[i]! }, excluded: false } });
      }
    }
    return {
      ...printed,
      id: ids[i],
      source: {
        section: section === null ? null : section + off,
        pos,
        fileId: opts.fileIdFor(section),
        cutOff: cutOff ?? null,
        ...(mark ? { mark } : {}),
      },
      overlap,
      excluded,
    };
  });
  return { lines, touch };
}

/** What to remember about this reading on the receipt, added to what earlier readings left. */
export function readingMeta(
  join: JoinResult,
  failed: { from: number; to: number; why: string }[],
  sections: number,
  previous: ReadingMeta | null | undefined,
  sectionOffset = 0,
): ReadingMeta {
  const shift = (n: number) => (n === 0 ? 0 : n + sectionOffset);
  return {
    sections: sectionOffset + sections,
    unread: [...(previous?.unread ?? []), ...failed.map((f) => ({ from: f.from + sectionOffset, to: f.to + sectionOffset, why: f.why }))],
    seams: [...(previous?.seams ?? []), ...join.seams.map((s) => ({ ...s, upper: shift(s.upper), lower: shift(s.lower) }))],
  };
}

/** A short account of what the join did, for the review screen. */
export function joinNotes(join: JoinResult): {
  countedOnce: number;
  toReview: number;
  /** Joins lined up by a margin mark. */
  byMark: number;
  /** Margin marks seen in only one photo. */
  loneMarks: number[];
  /** Marks in both photos that didn't line up with the print. */
  markConflicts: number[];
} {
  const countedOnce = join.lines.filter((l) => l.excluded).length;
  const toReview = join.lines.filter((l) => l.pair?.state === 'review' && (l.pair.other.lineId !== undefined || l.pair.other.index! < join.lines.indexOf(l))).length;
  return {
    countedOnce,
    toReview,
    byMark: join.seams.filter((s) => s.mark).length,
    loneMarks: join.seams.flatMap((s) => s.loneMarks ?? []),
    markConflicts: join.seams.flatMap((s) => (s.markConflict ? [s.markConflict] : [])),
  };
}
