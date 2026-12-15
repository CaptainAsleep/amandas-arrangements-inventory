import { describe, expect, it } from 'vitest';
import { formatMoney, mismatchHint, lineState, lineTotal, parseMoney, remainingUnits, summarize, unitCost, type ReceiptLine } from '../src/domain/receipts';

const line = (o: Partial<ReceiptLine>): ReceiptLine => ({
  id: 'l',
  seq: 1,
  itemNumber: '',
  description: '',
  purchaseQty: 1,
  regularPriceCents: null,
  actualPriceCents: null,
  lineDiscountCents: null,
  lineTotalCents: null,
  class: 'inventory',
  expectedUnits: 1,
  recordedUnits: 0,
  productId: null,
  ...o,
});

// Acceptance step 1: two 50-packs, packing tape, a personal gift.
const ornaments = line({ id: 'o', description: 'Glass ornaments 50pk', purchaseQty: 2, regularPriceCents: 1999, actualPriceCents: 1199, expectedUnits: 100 });
const tape = line({ id: 't', description: 'Packing tape', actualPriceCents: 499, class: 'supplies' });
const gift = line({ id: 'g', description: 'Scented candle', actualPriceCents: 1500, class: 'personal' });

describe('lines', () => {
  it('calculates a line total when it is not printed', () => {
    expect(lineTotal(ornaments)).toBe(2398);
    expect(lineTotal(line({ actualPriceCents: 500, purchaseQty: 3, lineDiscountCents: 150 }))).toBe(1350);
  });
  it('uses the printed total when there is one', () => {
    expect(lineTotal(line({ actualPriceCents: 500, purchaseQty: 3, lineTotalCents: 1400 }))).toBe(1400);
  });
  it('costs a usable piece from packs (R06): $23.98 / 100 = 24¢', () => {
    expect(unitCost(ornaments)).toBe(24);
  });
  it('keeps unknown amounts unknown', () => {
    expect(lineTotal(line({}))).toBeNull();
    expect(unitCost(line({}))).toBeNull();
  });
  it('Supplies and Personal resolve the line; Inventory resolves when all pieces are placed (R01b, R02)', () => {
    expect(lineState(tape)).toBe('resolved');
    expect(lineState(gift)).toBe('resolved');
    expect(lineState(ornaments)).toBe('pending');
    expect(lineState({ ...ornaments, recordedUnits: 60 })).toBe('partial');
    expect(remainingUnits({ ...ornaments, recordedUnits: 60 })).toBe(40);
    expect(lineState({ ...ornaments, recordedUnits: 100 })).toBe('resolved');
  });
});

describe('receipt summary', () => {
  const header = { retailer: 'Hobby Lobby', storeLocation: '', date: '2026-12-01', subtotalCents: 4397, discountCents: null, taxCents: 264, totalCents: 4661 };
  it('keeps Personal out of business totals and reconciles to the printed total', () => {
    const s = summarize(header, [ornaments, tape, gift]);
    expect(s.businessLinesCents).toBe(2398 + 499);
    expect(s.personalCents).toBe(1500);
    expect(s.differenceCents).toBe(0);
    expect(s.unallocated).toBe(true); // tax not spread across lines
    expect(s.openLines).toBe(1);
    expect(s.remainingUnits).toBe(100);
  });
  it('flags a mismatch, e.g. a missing line', () => {
    expect(summarize(header, [ornaments, tape]).differenceCents).toBe(1500);
  });
  it('cannot reconcile while a line amount is unknown', () => {
    expect(summarize(header, [ornaments, line({})]).differenceCents).toBeNull();
  });
});

describe('money', () => {
  it('parses what people type', () => {
    expect(parseMoney('$1,234.5')).toBe(123450);
    expect(parseMoney('11.99')).toBe(1199);
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('abc')).toBeNaN();
  });
  it('formats', () => {
    expect(formatMoney(123450)).toBe('$1,234.50');
    expect(formatMoney(null)).toBe('—');
  });
});

describe('when lines and the printed total disagree', () => {
  const a = line({ id: 'a', itemNumber: '111', description: 'Stem', actualPriceCents: 399 });
  const b = line({ id: 'b', itemNumber: '111', description: 'Stem', actualPriceCents: 399 });
  const c = line({ id: 'c', description: 'Wreath', actualPriceCents: 2999 });
  it('points at a line read twice from overlapping sections', () => {
    expect(mismatchHint([a, b, c], -399)).toEqual({ kind: 'doubled', lines: [a, b] });
  });
  it('says how much is missing or extra otherwise', () => {
    expect(mismatchHint([a, c], 598)).toEqual({ kind: 'missing', cents: 598 });
    expect(mismatchHint([a, c], -100)).toEqual({ kind: 'extra', cents: 100 });
    expect(mismatchHint([a, c], 0)).toBeNull();
  });
});
