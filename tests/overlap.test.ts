/**
 * Overlapping receipt photographs (brief §2) and batch reading (§1), with
 * SIMULATED extraction results: no photos and no live reader. What the live
 * reader returns for real photos has to be checked end to end separately.
 */
import { describe, expect, it } from 'vitest';
import { compareLines, joinSections, matchSeam } from '../src/media/overlap';
import { readSections, promptFor, type BatchResult } from '../src/media/readReceipt';
import { EMPTY_READING, type ReadLine, type ReceiptReading } from '../src/media/receiptReading';
import type { ProcessedImage } from '../src/media/process';
import { linesFromJoin, readingMeta } from '../src/data/readingLines';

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
const sku = (n: string, d: string, qty: number, unit: number, o: Partial<ReadLine> = {}) =>
  L(d, unit * qty, { itemNumber: n, purchaseQty: qty, actualPriceCents: unit, ...o });

describe('comparing two readings', () => {
  it('uses every field: a matching SKU is not enough when the amounts differ', () => {
    const a = sku('198973796874', 'ASH PICK GLTR COI', 2, 79);
    expect(compareLines(a, sku('198973796874', 'ASH PICK GLTR COI', 2, 79))).toBe('same');
    expect(compareLines(a, sku('198973796874', 'ASH PICK GLTR COI', 2, 78))).toBe('different');
    expect(compareLines(a, sku('198973796898', 'ASH PICK GLTR COI', 2, 79))).toBe('different');
    expect(compareLines(a, sku('198973796874', 'ASH PICK GLTR COI', 2, 79, { regularPriceCents: 199 }))).toBe('same');
    expect(compareLines(a, sku('198973796874', 'ASH PICK GLTR COI', 2, 79, { regularPriceCents: 199 }))).not.toBe('different');
  });
  it('tolerates a misread letter, and a line cut off at a photo edge', () => {
    expect(compareLines(L('WREATH GRAPEVINE 24IN', 2999), L('WREATH GRAPEVlNE 24IN', 2999))).toBe('same');
    expect(compareLines(L('WREATH GRAPEVINE 24IN', 2999), L('WREATH GRAPE', 2999, { cutOff: 'top' }))).toBe('same');
    expect(compareLines(L('WREATH GRAPEVINE 24IN', 2999), L('PUMPKIN VELVET', 2999))).toBe('different');
  });
});

describe('where two photos meet', () => {
  it('two different lines in the same order at the join are one physical overlap: counted once automatically', () => {
    const m = matchSeam([L('A', 100), L('B', 200), L('C', 300)], [L('B', 200), L('C', 300), L('D', 400)]);
    expect(m).toMatchObject({ overlap: 2, confident: true });
  });
  it('a single identical line at the join could be either: flagged, not removed', () => {
    const m = matchSeam([L('A', 100), L('X', 999)], [L('X', 999), L('D', 400)]);
    expect(m).toMatchObject({ overlap: 1, confident: false });
  });
  it('a run of identical lines is flagged too (several scans of one product)', () => {
    const m = matchSeam([L('A', 100), L('X', 999), L('X', 999)], [L('X', 999), L('X', 999), L('D', 400)]);
    expect(m).toMatchObject({ overlap: 2, confident: false });
  });
  it('a line cut off by the bottom edge of one photo and whole at the top of the next is the same line', () => {
    const m = matchSeam([L('A', 100), L('X', 999, { cutOff: 'bottom', description: 'X' })], [L('X', 999), L('D', 400)]);
    expect(m).toMatchObject({ overlap: 1, confident: true });
  });
  it('lines in the middle of photos never count as overlap, only the facing edges', () => {
    const m = matchSeam([L('X', 999), L('A', 100)], [L('B', 200), L('X', 999)]);
    expect(m.overlap).toBe(0);
  });
});

describe('acceptance 3 and 4: overlap vs. real repeat purchases', () => {
  it('3: the same printed lines in overlapping photos do not create duplicate purchases', () => {
    const j = joinSections([
      { section: 1, lines: [L('A', 100), L('B', 200), L('C', 300)] },
      { section: 2, lines: [L('B', 200), L('C', 300), L('D', 400)] },
    ]);
    const counted = j.lines.filter((l) => !l.excluded);
    expect(counted.map((l) => l.description)).toEqual(['A', 'B', 'C', 'D']);
    // Nothing is thrown away: both readings are kept, with where they came from.
    expect(j.lines).toHaveLength(6);
    const setAside = j.lines.filter((l) => l.excluded);
    expect(setAside.map((l) => [l.description, l.section, l.pos])).toEqual([
      ['B', 2, 1],
      ['C', 2, 2],
    ]);
    expect(setAside.every((l) => l.pair?.state === 'auto')).toBe(true);
  });
  it('4: two legitimate identical purchases at a photo boundary are not silently discarded', () => {
    // The photos don't overlap at all; the item was simply bought twice across the boundary.
    const j = joinSections([
      { section: 1, lines: [L('A', 100), L('SNOW GLOBE', 1499)] },
      { section: 2, lines: [L('SNOW GLOBE', 1499), L('D', 400)] },
    ]);
    expect(j.lines.filter((l) => !l.excluded)).toHaveLength(4);
    const flagged = j.lines.filter((l) => l.pair?.state === 'review');
    expect(flagged.map((l) => l.section)).toEqual([1, 2]);
  });
  it('the same item rung up twice inside one photo is never touched', () => {
    const j = joinSections([
      { section: 1, lines: [L('X', 999), L('X', 999)] },
      { section: 2, lines: [L('Y', 100)] },
    ]);
    expect(j.lines.every((l) => !l.excluded && !l.pair)).toBe(true);
    expect(j.seams[0]).toMatchObject({ upper: 1, lower: 2, overlap: 0, gap: true });
  });
  it('keeps the fuller reading when one copy was cut off', () => {
    const j = joinSections([
      { section: 1, lines: [L('A', 100), L('WREATH GRAPE', 2999, { cutOff: 'bottom', itemNumber: '' })] },
      { section: 2, lines: [L('WREATH GRAPEVINE 24IN', 2999, { itemNumber: '2219806' }), L('D', 400)] },
    ]);
    const kept = j.lines.filter((l) => !l.excluded);
    expect(kept.map((l) => l.description)).toEqual(['A', 'WREATH GRAPEVINE 24IN', 'D']);
  });
  it('a page added later is compared with the end of the receipt as saved', () => {
    const existing = [
      { id: 'l1', line: L('A', 100) },
      { id: 'l2', line: L('B', 200) },
    ];
    const j = joinSections([{ section: 1, lines: [L('A', 100), L('B', 200), L('C', 300)] }], existing);
    expect(j.lines.map((l) => l.excluded)).toEqual([true, true, false]);
    expect(j.lines[0]!.pair?.other).toEqual({ lineId: 'l1' });
  });
});

// ---------- batches: simulated reader ----------

const photo = (n: number) =>
  ({ original: new Blob([new Uint8Array(1000 + n)]), contentType: 'image/jpeg', width: 3024, height: 4032, preview: null, thumb: null, note: null, ms: 0 }) as unknown as ProcessedImage;

/** One long receipt of 8 photos, each overlapping the next by its last line + the next's first line. */
const receiptPhotos: ReadLine[][] = Array.from({ length: 8 }, (_, i) => [
  ...(i > 0 ? [L(`LINE ${i * 3 - 1}`, 100 * (i * 3 - 1)), L(`LINE ${i * 3}`, 100 * (i * 3))] : []),
  L(`LINE ${i * 3 + 1}`, 100 * (i * 3 + 1)),
  L(`LINE ${i * 3 + 2}`, 100 * (i * 3 + 2)),
  L(`LINE ${i * 3 + 3}`, 100 * (i * 3 + 3)),
]);

function fakeReader(fail: Set<number> = new Set()) {
  const calls: [number, number][] = [];
  const read = async (_imgs: ProcessedImage[], [a, b]: [number, number], mode: 'receipt' | 'page'): Promise<ReceiptReading> => {
    calls.push([a, b]);
    if (fail.has(a)) throw new Error('AI: Error fetching from https://x: [503 ] unavailable');
    const items = receiptPhotos.slice(a, b).flatMap((lines, k) => lines.map((l) => ({ ...l, section: k + 1 })));
    return {
      ...EMPTY_READING,
      ...(mode === 'receipt' ? { retailer: 'At Home', date: '2026-12-10' } : {}),
      ...(b === 8 ? { subtotalCents: 30000, totalCents: 31800 } : {}),
      items,
    };
  };
  return { read, calls };
}

describe('acceptance 1 and 2: batches', () => {
  it('1: a receipt with more than six photos is read in batches and joined into one transaction', async () => {
    const { read, calls } = fakeReader();
    const res = await readSections(Array.from({ length: 8 }, (_, i) => photo(i)), 'receipt', undefined, { readBatch: read });
    expect(calls.length).toBe(2);
    expect(res.reading.retailer).toBe('At Home');
    expect(res.reading.totalCents).toBe(31800);
    const counted = res.join.lines.filter((l) => !l.excluded);
    expect(counted.map((l) => l.description)).toEqual(Array.from({ length: 24 }, (_, i) => `LINE ${i + 1}`));
    // Overlaps handled the same way within a batch and across the join between batches (photos 4 and 5 / 5 and 6).
    expect(res.join.seams).toHaveLength(7);
    expect(res.join.seams.every((s) => s.overlap === 2 && s.confident)).toBe(true);
    expect(res.failed).toEqual([]);
  });

  it('2: a failed batch is kept with its photos and retried on its own; successful batches are not read again', async () => {
    const imgs = Array.from({ length: 8 }, (_, i) => photo(i));
    const first = fakeReader(new Set([4]));
    const res = await readSections(imgs, 'receipt', undefined, { readBatch: first.read });
    expect(res.failed).toEqual([{ index: 1, from: 5, to: 8, why: expect.any(String) }]);
    // Sections 1–4 are still there, and the gap is known.
    expect(res.join.lines.filter((l) => !l.excluded)).toHaveLength(12);
    const meta = readingMeta(res.join, res.failed, 8, null);
    expect(meta.unread).toEqual([{ from: 5, to: 8, why: expect.any(String) }]);

    const second = fakeReader();
    const again = await readSections(imgs, 'receipt', undefined, { readBatch: second.read, previous: res.batches, only: [res.failed[0]!.index] });
    expect(second.calls).toEqual([[4, 8]]);
    expect(again.failed).toEqual([]);
    expect(again.join.lines.filter((l) => !l.excluded)).toHaveLength(24);
    expect(again.reading.retailer).toBe('At Home');
  });

  it('asks the reader to list repeats under each photo instead of removing them', () => {
    const p = promptFor(4, 'receipt', false);
    expect(p).toMatch(/List it under EACH photo/);
    expect(p).toMatch(/Do not remove repeats/);
  });

  it('every reading is saved with its photo, and overlap pairs point at each other', () => {
    const j = joinSections([
      { section: 1, lines: [L('A', 100), L('B', 200), L('C', 300)] },
      { section: 2, lines: [L('B', 200), L('C', 300), L('D', 400)] },
    ]);
    let n = 0;
    const { lines } = linesFromJoin(j, { newId: () => `id${++n}`, fileIdFor: (s) => `file${s}` });
    expect(lines).toHaveLength(6);
    expect(lines[3]).toMatchObject({ id: 'id4', excluded: true, source: { section: 2, pos: 1, fileId: 'file2' }, overlap: { otherLineId: 'id2', state: 'auto', seam: [1, 2] } });
    expect(lines[1]).toMatchObject({ excluded: false, overlap: { otherLineId: 'id4' } });
    // Printed fields are untouched.
    expect(lines[3]).toMatchObject({ description: 'B', lineTotalCents: 200, purchaseQty: 1 });
    expect(lines[3]).not.toHaveProperty('pair');
  });
});

describe('batch bookkeeping', () => {
  it('a previous result is not changed by a retry', async () => {
    const imgs = Array.from({ length: 8 }, (_, i) => photo(i));
    const res = await readSections(imgs, 'receipt', undefined, { readBatch: fakeReader(new Set([0])).read });
    const before: BatchResult[] = JSON.parse(JSON.stringify(res.batches.map((b) => ({ ...b, reading: b.reading ? 'read' : null }))));
    await readSections(imgs, 'receipt', undefined, { readBatch: fakeReader().read, previous: res.batches, only: [0] });
    expect(res.batches.map((b) => ({ ...b, reading: b.reading ? 'read' : null }))).toEqual(before);
  });
});
