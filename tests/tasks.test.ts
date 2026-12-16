/** Cataloging tasks, store item-number settings and reconciliation (brief §3–9): pure logic. */
import { describe, expect, it } from 'vitest';
import {
  buildTasks,
  checklistCounts,
  drawFromTask,
  exactShare,
  priceTiers,
  storeSetting,
  type StoreSetting,
  type StoredTask,
} from '../src/domain/tasks';
import { reconcile } from '../src/domain/reconcile';
import type { ReceiptLine } from '../src/domain/receipts';

let n = 0;
const line = (o: Partial<ReceiptLine>): ReceiptLine => ({
  id: `l${++n}`,
  seq: n,
  itemNumber: '',
  description: '',
  purchaseQty: 1,
  regularPriceCents: null,
  actualPriceCents: null,
  lineDiscountCents: null,
  lineTotalCents: null,
  class: 'inventory',
  expectedUnits: o.purchaseQty ?? 1,
  recordedUnits: 0,
  productId: null,
  ...o,
});

const atHome: StoreSetting = { name: 'At Home', itemNumbers: 'product', assorted: [] };
const unknown: StoreSetting = { name: 'Michaels', itemNumbers: 'unknown', assorted: [] };

/** The real At Home receipt from the brief, with an unrelated line between and the look-alike SKU. */
function atHomeReceipt() {
  n = 0;
  return [
    line({ itemNumber: '198973796874', description: 'Ash Pick Gltr Coi', purchaseQty: 2, actualPriceCents: 79, regularPriceCents: 199, lineTotalCents: 158 }),
    line({ itemNumber: '198973796898', description: 'Ash Pick Gltr Coi', purchaseQty: 1, actualPriceCents: 199, lineTotalCents: 199 }),
    line({ itemNumber: '198973796874', description: 'Ash Pick Gltr Coi', purchaseQty: 2, actualPriceCents: 78, regularPriceCents: 199, lineTotalCents: 156 }),
    line({ itemNumber: '777000111', description: 'Velvet Pumpkin Sm', purchaseQty: 1, actualPriceCents: 499, lineTotalCents: 499 }),
    line({ itemNumber: '198973796874', description: 'Ash Pick Gltr Coi', purchaseQty: 2, actualPriceCents: 77, regularPriceCents: 199, lineTotalCents: 154 }),
  ];
}

describe('acceptance 5 and 6: automatic consolidation at a product-specific store', () => {
  it('5: three nonconsecutive lines of SKU 198973796874 at different prices make one six-piece task totaling $4.68', () => {
    const { tasks } = buildTasks(atHomeReceipt(), [], { store: atHome });
    const ash = tasks.find((t) => t.itemNumber === '198973796874')!;
    expect(ash).toMatchObject({
      kind: 'auto',
      description: 'Ash Pick Gltr Coi',
      units: 6,
      remaining: 6,
      paidCents: 468,
      regularCents: 1194,
    });
    expect(ash.lines.map((l) => [l.seq, l.lineTotalCents])).toEqual([
      [1, 158],
      [3, 156],
      [5, 154],
    ]);
  });
  it('6: SKU 198973796898 stays its own task despite the identical description', () => {
    const { tasks } = buildTasks(atHomeReceipt(), [], { store: atHome });
    expect(tasks.map((t) => [t.kind, t.itemNumber, t.units])).toEqual([
      ['auto', '198973796874', 6],
      ['line', '198973796898', 1],
      ['line', '777000111', 1],
    ]);
  });
  it('the same receipt at a store not yet confirmed keeps every line separate', () => {
    const { tasks } = buildTasks(atHomeReceipt(), [], { store: unknown });
    expect(tasks).toHaveLength(5);
    expect(tasks.every((t) => t.kind === 'line')).toBe(true);
  });
  it('an item number marked as assorted, or separated on this receipt, is not combined', () => {
    expect(buildTasks(atHomeReceipt(), [], { store: { ...atHome, assorted: ['198973796874'] } }).tasks).toHaveLength(5);
    expect(buildTasks(atHomeReceipt(), [], { store: atHome, autoOff: ['198973796874'] }).tasks).toHaveLength(5);
  });
  it('consolidation waits for overlap decisions: a possible repeat is never combined with its twin', () => {
    n = 0;
    const ls = [
      line({ itemNumber: '555', description: 'Snow Globe', lineTotalCents: 499, overlap: { otherLineId: 'l2', state: 'review', seam: [2, 3], why: '' } }),
      line({ itemNumber: '555', description: 'Snow Globe', lineTotalCents: 499, overlap: { otherLineId: 'l1', state: 'review', seam: [2, 3], why: '' } }),
    ];
    expect(buildTasks(ls, [], { store: atHome }).tasks.map((t) => [t.kind, t.review])).toEqual([
      ['line', true],
      ['line', true],
    ]);
    // Kept both: now two real purchases of one product, combined.
    ls.forEach((l) => (l.overlap!.state = 'keepBoth'));
    expect(buildTasks(ls, [], { store: atHome }).tasks.map((t) => [t.kind, t.units])).toEqual([['auto', 2]]);
  });
  it('conflicting descriptions under one number are flagged, not combined', () => {
    n = 0;
    const ls = [
      line({ itemNumber: '555', description: 'Berry Stem Red', lineTotalCents: 599 }),
      line({ itemNumber: '555', description: 'Glass Ornament Gold', lineTotalCents: 599 }),
    ];
    const r = buildTasks(ls, [], { store: atHome });
    expect(r.tasks.every((t) => t.kind === 'line')).toBe(true);
    expect(r.conflicts).toEqual([expect.objectContaining({ itemNumber: '555', reason: 'descriptions' })]);
  });
});

describe('acceptance 7: Hobby Lobby department codes', () => {
  it('Hobby Lobby is Department / Generic until changed, and new stores start Unknown', () => {
    expect(storeSetting('HOBBY LOBBY #312', {}).itemNumbers).toBe('department');
    expect(storeSetting('At Home', {}).itemNumbers).toBe('unknown');
    expect(storeSetting('At Home', { athome: atHome }).itemNumbers).toBe('product');
  });
  it('7: unrelated purchases under 104000000 stay separate, even at the same price', () => {
    n = 0;
    const ls = [0, 1, 2].map(() => line({ itemNumber: '104000000', description: 'Christmas', actualPriceCents: 599, lineTotalCents: 599 }));
    const { tasks, conflicts } = buildTasks(ls, [], { store: storeSetting('Hobby Lobby', {}) });
    expect(tasks).toHaveLength(3);
    expect(conflicts).toEqual([]);
  });
});

describe('acceptance 8–10: combining and splitting (task layer only)', () => {
  it('8: three Hobby Lobby lines combined by hand are one three-piece task; prices may differ', () => {
    n = 0;
    const ls = [
      line({ itemNumber: '104000000', description: 'Christmas', actualPriceCents: 599, lineTotalCents: 599 }),
      line({ itemNumber: '104000000', description: 'Christmas', actualPriceCents: 1999, lineTotalCents: 1999 }),
      line({ itemNumber: '104000000', description: 'Christmas', actualPriceCents: 599, lineTotalCents: 599 }),
      line({ itemNumber: '104000000', description: 'Christmas', actualPriceCents: 649, lineTotalCents: 649 }),
    ];
    const stored: StoredTask[] = [{ id: 't1', kind: 'combine', lineIds: ['l1', 'l3', 'l4'] }];
    const { tasks } = buildTasks(ls, stored, { store: storeSetting('Hobby Lobby', {}) });
    expect(tasks.map((t) => [t.kind, t.units, t.paidCents])).toEqual([
      ['combine', 3, 1847],
      ['line', 1, 1999],
    ]);
  });
  it('9: one six-piece line split 3 / 2 / 1 is three tasks that draw from it', () => {
    n = 0;
    const ls = [line({ itemNumber: '198973796900', description: 'Ornament Asst', purchaseQty: 6, actualPriceCents: 167, lineTotalCents: 1000 })];
    const split = (id: string, units: number, label: string, order: number): StoredTask => ({ id, kind: 'split', splitId: 's', lineIds: ['l1'], units, label, recorded: 0, order });
    const { tasks } = buildTasks(ls, [split('z', 3, 'Red', 1), split('b', 2, 'Gold', 2), split('a', 1, 'White', 3)], { store: atHome });
    expect(tasks.map((t) => [t.kind, t.label, t.units, t.remaining])).toEqual([
      ['split', 'Red', 3, 3],
      ['split', 'Gold', 2, 2],
      ['split', 'White', 1, 1],
    ]);
    expect(tasks.every((t) => !t.splitStale)).toBe(true);
    expect(checklistCounts(tasks, ls)).toMatchObject({ tasksRemaining: 3, lines: 1, piecesToPlace: 6 });
  });
  it('10: separating leaves the lines exactly as they were', () => {
    const ls = atHomeReceipt();
    const before = JSON.stringify(ls);
    buildTasks(ls, [], { store: atHome });
    buildTasks(ls, [], { store: atHome, autoOff: ['198973796874'] });
    expect(JSON.stringify(ls)).toBe(before);
  });
});

describe('drawing and pricing pieces', () => {
  it('draws from lines in printed order, only what each has left', () => {
    const ls = atHomeReceipt();
    ls[0]!.recordedUnits = 1;
    const { tasks } = buildTasks(ls, [], { store: atHome });
    const ash = tasks[0]!;
    expect(ash.remaining).toBe(5);
    expect(drawFromTask(ash, 4).map((d) => [d.line.seq, d.units])).toEqual([
      [1, 1],
      [3, 2],
      [5, 1],
    ]);
  });
  it('11: exact cents — the line’s lots add up to its printed total however the pieces are split', () => {
    // $10.00 for 6 pieces placed as 3 + 2 + 1.
    let units = 0;
    let cents = 0;
    const parts: number[] = [];
    for (const k of [3, 2, 1]) {
      const c = exactShare(1000, 6, units, cents, k);
      parts.push(c);
      units += k;
      cents += c;
    }
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(parts).toEqual([500, 333, 167]);
    expect(priceTiers(333, 2)).toEqual([
      { units: 1, unitCents: 167 },
      { units: 1, unitCents: 166 },
    ]);
    expect(priceTiers(158, 2)).toEqual([{ units: 2, unitCents: 79 }]);
    expect(priceTiers(1000, 3).reduce((n, t) => n + t.units * t.unitCents, 0)).toBe(1000);
  });
});

describe('reconciliation (brief §3)', () => {
  it('the brief’s example: an excluded $9.99 explains the gap to the printed subtotal', () => {
    n = 0;
    const kept = line({ description: 'Frosted Pine Pick', actualPriceCents: 999, lineTotalCents: 999, overlap: { otherLineId: 'l2', state: 'auto', seam: [5, 6], why: '' } });
    const setAside = line({
      description: 'Frosted Pine Pick',
      actualPriceCents: 999,
      lineTotalCents: 999,
      excluded: true,
      overlap: { otherLineId: 'l1', state: 'auto', seam: [5, 6], why: '' },
    });
    const rest = line({ description: 'Everything else', actualPriceCents: 16464, lineTotalCents: 16464 });
    const r = reconcile({ retailer: 'At Home', storeLocation: '', date: null, subtotalCents: 18462, discountCents: null, taxCents: 1108, totalCents: 19570 }, [kept, setAside, rest]);
    expect(r).toMatchObject({ basis: 'subtotal', printedSubtotalCents: 18462, calculatedSubtotalCents: 17463, differenceCents: 999 });
    expect(r.issues[0]).toMatchObject({ kind: 'excluded', cents: 999, explains: true, line: { id: 'l2' } });
  });
  it('an undecided repeat is always listed, and points out when counting once would match', () => {
    n = 0;
    const a = line({ description: 'Snow Globe', actualPriceCents: 1499, lineTotalCents: 1499, overlap: { otherLineId: 'l2', state: 'review', seam: [2, 3], why: '' } });
    const b = line({ description: 'Snow Globe', actualPriceCents: 1499, lineTotalCents: 1499, overlap: { otherLineId: 'l1', state: 'review', seam: [2, 3], why: '' } });
    const r1 = reconcile({ retailer: '', storeLocation: '', date: null, subtotalCents: 1499, discountCents: null, taxCents: null, totalCents: null }, [a, b]);
    expect(r1.differenceCents).toBe(-1499);
    expect(r1.issues).toEqual([expect.objectContaining({ kind: 'review', explains: true, line: expect.objectContaining({ id: 'l2' }) })]);
    // Matching the subtotal never decides it: both lines are still counted.
    expect(r1.calculatedSubtotalCents).toBe(2998);
    const r2 = reconcile({ retailer: '', storeLocation: '', date: null, subtotalCents: 2998, discountCents: null, taxCents: null, totalCents: null }, [a, b]);
    expect(r2.differenceCents).toBe(0);
    expect(r2.issues).toEqual([expect.objectContaining({ kind: 'review', explains: false })]);
  });
  it('unread sections and photos that don’t overlap are reported', () => {
    n = 0;
    const r = reconcile(
      {
        retailer: '',
        storeLocation: '',
        date: null,
        subtotalCents: 5000,
        discountCents: null,
        taxCents: null,
        totalCents: null,
        reading: {
          sections: 10,
          unread: [{ from: 6, to: 10, why: 'No connection.' }],
          seams: [{ upper: 2, lower: 3, overlap: 0, confident: false, gap: true, unread: false }],
        },
      },
      [line({ actualPriceCents: 1000, lineTotalCents: 1000 })],
    );
    expect(r.issues.map((i) => i.kind)).toEqual(['unread', 'gap']);
  });
  it('older receipts without photo information keep the plain doubled-line hint', () => {
    n = 0;
    const a = line({ description: 'Ribbon', lineTotalCents: 399, actualPriceCents: 399 });
    const b = line({ description: 'Ribbon', lineTotalCents: 399, actualPriceCents: 399 });
    const r = reconcile({ retailer: '', storeLocation: '', date: null, subtotalCents: 399, discountCents: null, taxCents: null, totalCents: null }, [a, b]);
    expect(r.issues).toEqual([{ kind: 'doubled', lines: [a, b] }]);
  });
});
