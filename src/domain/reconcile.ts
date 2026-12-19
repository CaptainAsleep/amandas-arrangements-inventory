/**
 * Receipt reconciliation (brief §3): does what was read add up to what was
 * printed, and if not, which reading problems could explain the gap?
 *
 * A matching subtotal can SUPPORT an overlap decision, but nothing here ever
 * removes or restores a line: it only points Amanda at the lines and photos.
 */
import { included, lineTotal, needsOverlapReview, type ReceiptHeader, type ReceiptLine } from './receipts';

/** What a reading of the receipt's photos left behind, stored on the receipt. */
export interface ReadingMeta {
  /** Photos read so far (section numbers run 1..sections). */
  sections: number;
  /** Photos that couldn't be read. */
  unread: { from: number; to: number; why?: string }[];
  /** Where neighboring photos met and what was found. */
  seams: {
    upper: number;
    lower: number;
    overlap: number;
    confident: boolean;
    gap: boolean;
    unread: boolean;
    /** Lined up by this margin mark. */
    mark?: number | null;
    /** A margin mark in both photos didn't line up with the print. */
    markConflict?: number | null;
    /** Margin marks seen in only one of the two photos. */
    loneMarks?: number[];
  }[];
}

export type ReconcileIssue =
  /** A repeat set aside as an overlap; `explains` = its amount is exactly the gap. */
  | { kind: 'excluded'; line: ReceiptLine; other: ReceiptLine | null; cents: number | null; explains: boolean; together?: boolean }
  /** An overlap still waiting for Count once / Keep both. */
  | { kind: 'review'; line: ReceiptLine; other: ReceiptLine | null; cents: number | null; explains: boolean }
  /** Kept both after review, and one of them is exactly the excess. */
  | { kind: 'keptBoth'; line: ReceiptLine; other: ReceiptLine | null; cents: number | null }
  | { kind: 'unread'; from: number; to: number; why?: string }
  /** No shared line was found between two photos: one may have been missed. */
  | { kind: 'gap'; upper: number; lower: number }
  /** A margin mark was read in only one of two neighboring photos, so that join wasn't pinned by it. */
  | { kind: 'loneMark'; mark: number; upper: number; lower: number }
  /** A margin mark is in both photos, but the lines beside it don't match. */
  | { kind: 'markConflict'; mark: number; upper: number; lower: number }
  | { kind: 'unknownAmounts'; count: number }
  /** Two identical lines worth exactly the excess, with no photo information (older receipts, typed lines). */
  | { kind: 'doubled'; lines: [ReceiptLine, ReceiptLine] };

export interface Reconciliation {
  /** What the lines are checked against: the printed subtotal when there is one, else the printed total. */
  basis: 'subtotal' | 'total' | null;
  printedSubtotalCents: number | null;
  /** Sum of the counted lines' amounts (line discounts and sale prices included). */
  calculatedSubtotalCents: number;
  /** Printed − calculated, when every counted line has an amount. Positive: lines are short. */
  differenceCents: number | null;
  /** The subtotal only matches once the receipt-level discount is taken off. */
  matchedAfterDiscount: boolean;
  printedTaxCents: number | null;
  printedTotalCents: number | null;
  unknownAmountLines: number;
  issues: ReconcileIssue[];
}

function sameItem(a: ReceiptLine, b: ReceiptLine): boolean {
  if (a.itemNumber && b.itemNumber) return a.itemNumber.trim() === b.itemNumber.trim();
  return a.description.trim().toLowerCase() === b.description.trim().toLowerCase();
}

export function reconcile(r: ReceiptHeader & { reading?: ReadingMeta | null }, lines: ReceiptLine[]): Reconciliation {
  const counted = lines.filter(included);
  const byId = new Map(lines.map((l) => [l.id, l]));
  let calc = 0;
  let unknown = 0;
  for (const l of counted) {
    const t = lineTotal(l);
    if (t === null) unknown++;
    else calc += t;
  }

  let basis: Reconciliation['basis'] = null;
  let diff: number | null = null;
  let afterDiscount = false;
  if (unknown === 0 && counted.length) {
    if (r.subtotalCents !== null) {
      basis = 'subtotal';
      diff = r.subtotalCents - calc;
      // Some stores print the subtotal after receipt-level coupons.
      if (diff !== 0 && r.discountCents && r.subtotalCents === calc - r.discountCents) {
        diff = 0;
        afterDiscount = true;
      }
    } else if (r.totalCents !== null) {
      basis = 'total';
      diff = r.totalCents - (calc - (r.discountCents ?? 0) + (r.taxCents ?? 0));
    }
  } else if (r.subtotalCents !== null) basis = 'subtotal';
  else if (r.totalCents !== null) basis = 'total';

  const issues: ReconcileIssue[] = [];
  const seenPair = new Set<string>();
  const pairKey = (a: string, b: string) => [a, b].sort().join('|');

  // Overlaps set aside: they can explain lines coming up short.
  const excluded = lines.filter((l) => l.excluded);
  const excludedSum = excluded.reduce((n, l) => n + (lineTotal(l) ?? 0), 0);
  for (const l of excluded) {
    const cents = lineTotal(l);
    const alone = diff !== null && diff > 0 && cents !== null && cents === diff;
    const together = !alone && diff !== null && diff > 0 && excluded.length > 1 && excludedSum === diff;
    issues.push({ kind: 'excluded', line: l, other: l.overlap ? (byId.get(l.overlap.otherLineId) ?? null) : null, cents, explains: alone || together, together });
  }

  // Overlaps still to decide: always listed, before reconciliation or placement.
  for (const l of counted.filter(needsOverlapReview)) {
    const otherId = l.overlap!.otherLineId;
    const key = pairKey(l.id, otherId);
    if (seenPair.has(key)) continue;
    seenPair.add(key);
    const other = byId.get(otherId) ?? null;
    // Report the later of the two readings: it's the one "Count once" would set aside.
    const later = other && !other.excluded && other.seq > l.seq ? other : l;
    const cents = lineTotal(later);
    issues.push({
      kind: 'review',
      line: later,
      other: later === l ? other : l,
      cents,
      explains: diff !== null && diff < 0 && cents === -diff,
    });
  }

  if (diff !== null && diff < 0) {
    for (const l of counted) {
      if (l.overlap?.state !== 'keepBoth') continue;
      const key = pairKey(l.id, l.overlap.otherLineId);
      if (seenPair.has(key)) continue;
      seenPair.add(key);
      const cents = lineTotal(l);
      if (cents === -diff) issues.push({ kind: 'keptBoth', line: l, other: byId.get(l.overlap.otherLineId) ?? null, cents });
    }
    // Older receipts and typed lines carry no photo information: fall back to the plain "same line twice" check.
    if (!issues.some((i) => i.kind === 'review' && i.explains)) {
      const plain = counted.filter((l) => !l.overlap);
      outer: for (let i = 0; i < plain.length; i++) {
        for (let j = i + 1; j < plain.length; j++) {
          const a = plain[i]!;
          const b = plain[j]!;
          if (sameItem(a, b) && lineTotal(a) === -diff && lineTotal(b) === -diff) {
            issues.push({ kind: 'doubled', lines: [a, b] });
            break outer;
          }
        }
      }
    }
  }

  for (const u of r.reading?.unread ?? []) issues.push({ kind: 'unread', from: u.from, to: u.to, why: u.why });
  if (diff !== null && diff > 0) {
    for (const s of r.reading?.seams ?? []) if (s.gap && s.upper > 0) issues.push({ kind: 'gap', upper: s.upper, lower: s.lower });
  }
  // Margin marks that didn't do their job are worth a look whether or not the totals match.
  for (const s of r.reading?.seams ?? []) {
    if (s.markConflict) issues.push({ kind: 'markConflict', mark: s.markConflict, upper: s.upper, lower: s.lower });
    for (const mark of s.loneMarks ?? []) issues.push({ kind: 'loneMark', mark, upper: s.upper, lower: s.lower });
  }
  if (unknown) issues.push({ kind: 'unknownAmounts', count: unknown });

  return {
    basis,
    printedSubtotalCents: r.subtotalCents,
    calculatedSubtotalCents: calc,
    differenceCents: diff,
    matchedAfterDiscount: afterDiscount,
    printedTaxCents: r.taxCents,
    printedTotalCents: r.totalCents,
    unknownAmountLines: unknown,
    issues,
  };
}

/** "between sections 5 and 6"; "where the new page meets the receipt". */
export function seamLabel(seam: [number, number] | undefined): string {
  if (!seam) return '';
  if (seam[0] === 0) return `where section ${seam[1]} meets the lines already on the receipt`;
  return `between sections ${seam[0]} and ${seam[1]}`;
}
