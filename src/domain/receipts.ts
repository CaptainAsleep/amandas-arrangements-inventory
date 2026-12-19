/**
 * Receipt math (R01a, R01b, R02, R06). All money is integer cents; any
 * amount can be unknown (null) and stays visibly unknown rather than $0.
 *
 * Receipt-level amounts (discounts, tax, total) are kept exactly as printed
 * and never spread across lines until Amanda chooses an allocation method
 * (pending decision). The summary shows what is still unallocated.
 */

export type LineClass = 'inventory' | 'supplies' | 'personal';
export type LineState = 'pending' | 'partial' | 'resolved';

export interface ReceiptLine {
  id: string;
  seq: number;
  itemNumber: string;
  description: string;
  /** As printed: e.g. 2 (two 50-packs). */
  purchaseQty: number;
  regularPriceCents: number | null;
  /** Price actually charged per purchased unit, before line discount. */
  actualPriceCents: number | null;
  lineDiscountCents: number | null;
  /** As printed; if missing it is calculated when possible. */
  lineTotalCents: number | null;
  class: LineClass;
  /** Usable pieces this line represents (R06): two 50-packs = 100. */
  expectedUnits: number;
  /** Pieces already placed or matched to stock. */
  recordedUnits: number;
  productId: string | null;
  /** Every item this line supplied (a mixed pack can supply several). */
  productIds?: string[];
  /** Where a line read from photos came from (brief §2): photo number, place in it, stored file. */
  source?: LineSource | null;
  /** This reading may be the same printed line as another one (overlapping photos). */
  overlap?: LineOverlap | null;
  /**
   * The repeat of a line photographed twice, counted once. Kept with its
   * reading and photo so it can be restored; never counted, placed or totalled.
   */
  excluded?: boolean;
}

export interface LineSource {
  /** Photo number across the receipt, 1-based. */
  section: number | null;
  /** Line's place in that photo, top to bottom. */
  pos: number | null;
  /** The receipt page (files[].id) it was read from. */
  fileId: string | null;
  cutOff?: 'top' | 'bottom' | null;
  /** Number handwritten in the margin beside this line, used to line photos up. */
  mark?: number | null;
}

/**
 * auto      — counted once automatically (strong evidence); the repeat is excluded
 * review    — can't tell: both kept and flagged until Amanda decides
 * countOnce — Amanda chose to count it once
 * keepBoth  — Amanda (or a restore) kept both as separate purchases
 */
export type OverlapState = 'auto' | 'review' | 'countOnce' | 'keepBoth';

export interface LineOverlap {
  otherLineId: string;
  state: OverlapState;
  /** The two photos where the readings meet (0 = the receipt as saved before). */
  seam: [number, number];
  why: string;
}

/** Counted on the receipt: everything but a repeat set aside as an overlap. */
export const included = (l: Pick<ReceiptLine, 'excluded'>): boolean => !l.excluded;

/** Waiting for Amanda: Count once or Keep both. Placement waits too. */
export const needsOverlapReview = (l: Pick<ReceiptLine, 'excluded' | 'overlap'>): boolean =>
  !l.excluded && l.overlap?.state === 'review';

export interface ReceiptHeader {
  retailer: string;
  storeLocation: string;
  date: string | null;
  subtotalCents: number | null;
  discountCents: number | null;
  taxCents: number | null;
  totalCents: number | null;
}

/** Printed line total, or qty × price − line discount when those are known. */
export function lineTotal(
  l: Pick<ReceiptLine, 'lineTotalCents' | 'actualPriceCents' | 'purchaseQty' | 'lineDiscountCents'>,
): number | null {
  if (l.lineTotalCents !== null) return l.lineTotalCents;
  if (l.actualPriceCents === null) return null;
  return l.actualPriceCents * l.purchaseQty - (l.lineDiscountCents ?? 0);
}

/** Cost per usable piece, from the line alone (receipt-level discount and tax not included). */
export function unitCost(l: Parameters<typeof lineTotal>[0] & Pick<ReceiptLine, 'expectedUnits'>): number | null {
  const t = lineTotal(l);
  if (t === null || l.expectedUnits <= 0) return null;
  return Math.round(t / l.expectedUnits);
}

export function remainingUnits(l: Pick<ReceiptLine, 'class' | 'expectedUnits' | 'recordedUnits'> & { excluded?: boolean }): number {
  return l.class === 'inventory' && !l.excluded ? Math.max(0, l.expectedUnits - l.recordedUnits) : 0;
}

/** Supplies and Personal resolve a line on their own (R01b). */
export function lineState(l: Pick<ReceiptLine, 'class' | 'expectedUnits' | 'recordedUnits'> & { excluded?: boolean }): LineState {
  if (l.excluded) return 'resolved';
  if (l.class !== 'inventory') return 'resolved';
  if (l.expectedUnits > 0 && l.recordedUnits >= l.expectedUnits) return 'resolved';
  return l.recordedUnits > 0 ? 'partial' : 'pending';
}

export interface ReceiptSummary {
  lines: number;
  openLines: number;
  remainingUnits: number;
  /** Sum of known line totals by class. */
  inventoryCents: number;
  suppliesCents: number;
  personalCents: number;
  /** Lines whose amount isn't known yet. */
  unknownAmountLines: number;
  /** Inventory + Supplies lines: what belongs to the business. Personal is excluded. */
  businessLinesCents: number;
  /**
   * Printed total minus (all line totals − receipt discount + tax), when
   * everything is known. Non-zero means a line is missing or mistyped.
   */
  differenceCents: number | null;
  /** True when receipt-level discount or tax exists and hasn't been allocated to lines. */
  unallocated: boolean;
}

export function summarize(r: ReceiptHeader, every: ReceiptLine[]): ReceiptSummary {
  const lines = every.filter(included);
  const sums = { inventory: 0, supplies: 0, personal: 0 };
  let unknown = 0;
  for (const l of lines) {
    const t = lineTotal(l);
    if (t === null) unknown++;
    else sums[l.class] += t;
  }
  const all = sums.inventory + sums.supplies + sums.personal;
  const difference =
    r.totalCents !== null && unknown === 0 && lines.length > 0 ? r.totalCents - (all - (r.discountCents ?? 0) + (r.taxCents ?? 0)) : null;
  return {
    lines: lines.length,
    openLines: lines.filter((l) => lineState(l) !== 'resolved').length,
    remainingUnits: lines.reduce((n, l) => n + remainingUnits(l), 0),
    inventoryCents: sums.inventory,
    suppliesCents: sums.supplies,
    personalCents: sums.personal,
    unknownAmountLines: unknown,
    businessLinesCents: sums.inventory + sums.supplies,
    differenceCents: difference,
    unallocated: Boolean(r.discountCents || r.taxCents),
  };
}

/** "$12.34" → 1234; "" → null. Accepts "12", "12.3", "$1,234.50". */
export function parseMoney(input: string): number | null {
  const s = input.replace(/[$,\s]/g, '');
  if (!s) return null;
  if (!/^-?\d*(\.\d{0,2})?$/.test(s) || s === '.' || s === '-') return Number.NaN;
  return Math.round(Number.parseFloat(s) * 100);
}

export function formatMoney(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—';
  const neg = cents < 0;
  const v = Math.abs(cents);
  return `${neg ? '−' : ''}$${Math.floor(v / 100).toLocaleString()}.${String(v % 100).padStart(2, '0')}`;
}

/** A pointer for Amanda when lines don't add up to the printed total. */
export type MismatchHint =
  { kind: 'doubled'; lines: [ReceiptLine, ReceiptLine] } | { kind: 'missing'; cents: number } | { kind: 'extra'; cents: number };

function sameItem(a: ReceiptLine, b: ReceiptLine): boolean {
  if (a.itemNumber && b.itemNumber) return a.itemNumber.trim() === b.itemNumber.trim();
  return a.description.trim().toLowerCase() === b.description.trim().toLowerCase();
}

/**
 * differenceCents = printed − lines. Negative: the lines add up to more, and a
 * line the same as another and worth exactly the gap was probably read twice
 * (overlapping photo sections). Positive: something is missing.
 */
export function mismatchHint(all: ReceiptLine[], differenceCents: number | null): MismatchHint | null {
  if (differenceCents === null || differenceCents === 0) return null;
  const lines = all.filter(included);
  if (differenceCents < 0) {
    const gap = -differenceCents;
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length; j++) {
        const a = lines[i]!;
        const b = lines[j]!;
        if (sameItem(a, b) && lineTotal(a) === gap && lineTotal(b) === gap) return { kind: 'doubled', lines: [a, b] };
      }
    }
    return { kind: 'extra', cents: gap };
  }
  return { kind: 'missing', cents: differenceCents };
}
