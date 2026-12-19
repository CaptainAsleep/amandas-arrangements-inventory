/**
 * Numbered margin marks: Amanda writes "1", "2", ... in the margin where one
 * photo ends, so the same number shows in both photos and pins the overlap.
 * SIMULATED extraction results; the live reader still has to be checked on
 * real marked photos.
 */
import { describe, expect, it } from 'vitest';
import { joinSections, matchByMark } from '../src/media/overlap';
import { promptFor } from '../src/media/readReceipt';
import { normalizeItems, type ReadLine } from '../src/media/receiptReading';
import { joinNotes, linesFromJoin, readingMeta } from '../src/data/readingLines';
import { reconcile } from '../src/domain/reconcile';

const L = (description: string, cents: number, o: Partial<ReadLine> = {}): ReadLine => ({
  itemNumber: '',
  description,
  purchaseQty: 1,
  regularPriceCents: null,
  actualPriceCents: cents,
  lineDiscountCents: null,
  lineTotalCents: cents,
  ...o,
});
const gold = (mark?: number) => L('12FT GOLD POLYFOAM BEAD GARLAN', 229, { itemNumber: '197154179772', ...(mark ? { mark } : {}) });
const pink = () => L('12FT PINK POLYFOAM BEAD GARLAN', 229, { itemNumber: '197154203804' });
const silver = () => L('12FT SILVER TINSEL GARLAND', 229, { itemNumber: '197154902042' });

describe('reading margin marks', () => {
  it('keeps a handwritten number on the line it is beside, and ignores nonsense', () => {
    const items = normalizeItems([
      { description: 'A', unitPrice: 1, mark: 3 },
      { description: 'B', unitPrice: 1, mark: '4' },
      { description: 'C', unitPrice: 1, mark: null },
      { description: 'D', unitPrice: 1, mark: -2 },
      { description: 'E', unitPrice: 1, mark: 'x' },
    ]);
    expect(items.map((i) => i.mark ?? null)).toEqual([3, 4, null, null, null]);
  });
  it('asks the reader for margin numbers, in every photo, never as prices', () => {
    for (const p of [promptFor(4, 'receipt', false), promptFor(1, 'page', false)]) {
      expect(p).toMatch(/handwritten in the margin/);
      expect(p).toMatch(/in EVERY photo where it appears/);
      expect(p).toMatch(/never an item, price, quantity/);
    }
  });
});

describe('joining photos by margin marks', () => {
  it('the At Home receipt: a mark pins the overlap inside a run of identical garlands', () => {
    // Photo 4 ends with 6 gold garlands; photo 5 starts with golds 4–6 (on a fold), then silver.
    // Amanda wrote "4" beside gold 4, near the bottom of photo 4.
    const photo4 = [pink(), pink(), gold(), gold(), gold(), gold(4), gold(), gold()];
    const photo5 = [gold(4), gold(), gold(), silver(), silver()];
    const { lines, seams } = joinSections([
      { section: 4, lines: photo4 },
      { section: 5, lines: photo5 },
    ]);
    expect(seams[0]).toMatchObject({ upper: 4, lower: 5, overlap: 3, confident: true, mark: 4 });
    const counted = lines.filter((l) => !l.excluded && l.itemNumber === '197154179772');
    expect(counted).toHaveLength(6);
    expect(lines.filter((l) => l.excluded)).toHaveLength(3);
    expect(lines.find((l) => l.excluded)!.pair).toMatchObject({ state: 'auto', why: expect.stringMatching(/margin mark “4”/) });
  });
  it('without the mark, the same photos are only flagged for review (the old behavior)', () => {
    const { seams, lines } = joinSections([
      { section: 4, lines: [pink(), gold(), gold(), gold(), gold(), gold(), gold()] },
      { section: 5, lines: [gold(), gold(), gold(), silver()] },
    ]);
    expect(seams[0]!.confident).toBe(false);
    expect(lines.some((l) => l.excluded)).toBe(false);
  });
  it('a mark written between two lines may be read beside either: one line either way is allowed', () => {
    // Mark beside the A line in photo 1, but beside the B line (just below it) in photo 2.
    const m = matchByMark([L('X', 50), L('A', 100, { mark: 1 }), L('B', 200), L('C', 300)], [L('A', 100), L('B', 200, { mark: 1 }), L('C', 300), L('D', 400)]);
    expect(m).toMatchObject({ overlap: 3, confident: true, mark: 1 });
  });
  it('a mark whose lines contradict the print does not join: the print decides, and it is reported', () => {
    const { seams } = joinSections([
      { section: 1, lines: [L('A', 100), L('B', 200, { mark: 2 })] },
      { section: 2, lines: [L('C', 300, { mark: 2 }), L('D', 400)] },
    ]);
    expect(seams[0]).toMatchObject({ overlap: 0, confident: false, markConflict: 2 });
    const meta = readingMeta({ lines: [], seams }, [], 2, null);
    const r = reconcile({ retailer: '', storeLocation: '', date: null, subtotalCents: null, discountCents: null, taxCents: null, totalCents: null, reading: meta } as never, []);
    expect(r.issues).toContainEqual({ kind: 'markConflict', mark: 2, upper: 1, lower: 2 });
  });
  it('a mark seen in only one photo is reported on the join it should have pinned', () => {
    const join = joinSections([
      { section: 1, lines: [L('A', 100), L('B', 200), L('C', 300, { mark: 1 })] },
      { section: 2, lines: [L('C', 300), L('D', 400), L('E', 500)] },
      { section: 3, lines: [L('E', 500), L('F', 600)] },
    ]);
    expect(join.seams[0]).toMatchObject({ upper: 1, lower: 2, loneMarks: [1] });
    expect(joinNotes(join)).toMatchObject({ byMark: 0, loneMarks: [1], markConflicts: [] });
    const r = reconcile(
      { retailer: '', storeLocation: '', date: null, subtotalCents: null, discountCents: null, taxCents: null, totalCents: null, reading: readingMeta(join, [], 3, null) } as never,
      [],
    );
    expect(r.issues).toContainEqual({ kind: 'loneMark', mark: 1, upper: 1, lower: 2 });
  });
  it('marks are saved with the line, and a page added later lines up with the saved mark', () => {
    const join = joinSections([{ section: 1, lines: [L('A', 100), L('B', 200, { mark: 1 })] }]);
    let n = 0;
    const { lines } = linesFromJoin(join, { newId: () => `l${++n}`, fileIdFor: () => 'f1' });
    expect(lines[1]!.source).toMatchObject({ section: 1, mark: 1 });
    expect(lines[0]!.source).not.toHaveProperty('mark');
    const existing = [
      { id: 'l1', line: { ...L('X', 229), mark: null } },
      { id: 'l2', line: { ...L('X', 229), mark: 7 } },
      { id: 'l3', line: { ...L('X', 229), mark: null } },
    ];
    const page = joinSections([{ section: 1, lines: [L('X', 229, { mark: 7 }), L('X', 229), L('X', 229), L('Y', 500)] }], existing);
    expect(page.seams[0]).toMatchObject({ upper: 0, overlap: 2, confident: true, mark: 7 });
    expect(page.lines.filter((l) => l.excluded)).toHaveLength(2);
    expect(page.seams[0]!.loneMarks).toBeUndefined();
  });
});
