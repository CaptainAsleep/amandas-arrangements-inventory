import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, increment, query, setDoc, updateDoc, where, writeBatch, type Firestore } from 'firebase/firestore';
import {
  StockError,
  addStock,
  changeStatus,
  createProduct,
  matchReceipt,
  revalueLot,
  moveStock,
  retireStock,
  transfer,
  undoReceiptLot,
  UndoBlocked,
  type Actor,
} from '../src/domain/stock';
import { holdingId } from '../src/domain/types';

const PROJECT = 'demo-amandas-inventory';
const EDITOR = 'amanda@example.com';
const VIEWER = 'michael@example.com';
const amanda: Actor = { email: EDITOR };

let env: RulesTestEnvironment;
let db: Firestore;

const asUser = (email: string) =>
  env.authenticatedContext(email.replace(/\W/g, '-'), { email, email_verified: true }).firestore() as unknown as Firestore;

async function product(id: string): Promise<{ ownedQty: number; availableQty: number }> {
  const s = await getDoc(doc(db, 'products', id));
  return { ownedQty: s.get('ownedQty'), availableQty: s.get('availableQty') };
}
async function qty(productId: string, loc: string, status: 'available' | 'damaged' | 'unavailable' | 'deployed' = 'available') {
  const s = await getDoc(doc(db, 'holdings', holdingId(productId, loc, status)));
  return s.exists() ? (s.get('qty') as number) : 0;
}
async function lots(productId: string) {
  const s = await getDocs(query(collection(db, 'acquisitions'), where('productId', '==', productId)));
  return s.docs.map((d) => ({ id: d.id, ...d.data() })) as { id: string; units: number; source: string }[];
}
const sum = (xs: { units: number }[]) => xs.reduce((n, x) => n + x.units, 0);

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(async () => {
  await env?.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const admin = ctx.firestore();
    await setDoc(doc(admin, 'members', EDITOR), { role: 'editor' });
    await setDoc(doc(admin, 'members', VIEWER), { role: 'viewer' });
  });
  db = asUser(EDITOR);
});

describe('acceptance walkthrough, steps 1–3 (stock side)', () => {
  it('two 50-packs split 60 in a tote / 40 staged, moved, then a repeat purchase of 20 → 120', async () => {
    const p = await createProduct(db, { name: 'Gold glass ornament', colors: ['gold'], holidays: ['christmas'] });
    const receipt = { source: 'receipt' as const, cost: { state: 'documented' as const, unitCents: 12 }, acquiredOn: '2026-11-28', retailer: 'Hobby Lobby', receiptId: 'r1', lineId: 'l1' };

    await addStock(db, amanda, { productId: p, locationId: 'tote-001', qty: 60, acquisition: receipt });
    await addStock(db, amanda, { productId: p, locationId: 'sorting-table', qty: 40, acquisition: receipt });
    expect(await product(p)).toEqual({ ownedQty: 100, availableQty: 100 });

    await moveStock(db, amanda, { productId: p, fromLocationId: 'sorting-table', toLocationId: 'tote-002', qty: 40 });
    await addStock(db, amanda, {
      productId: p,
      locationId: 'tote-002',
      qty: 20,
      acquisition: { ...receipt, acquiredOn: '2026-12-10', retailer: "Michaels", receiptId: 'r2', lineId: 'l1' },
    });

    expect(await product(p)).toEqual({ ownedQty: 120, availableQty: 120 });
    expect(await qty(p, 'tote-001')).toBe(60);
    expect(await qty(p, 'tote-002')).toBe(60);
    expect(await qty(p, 'sorting-table')).toBe(0);
    const l = await lots(p);
    expect(sum(l)).toBe(120); // purchase history covers every unit
    expect(new Set(l.map((x) => (x as unknown as { receiptId: string }).receiptId))).toEqual(new Set(['r1', 'r2']));
  });
});

describe("Amanda's six vases (clarification 2A/2B)", () => {
  it('2 available, 2 deployed, 1 damaged, 1 retired → 5 owned, 2 available', async () => {
    const p = await createProduct(db, { name: 'Ribbed white vase' });
    await addStock(db, amanda, { productId: p, locationId: 'tote-003', qty: 6 });
    await transfer(db, amanda, { productId: p, qty: 2, from: { locationId: 'tote-003', status: 'available' }, to: { locationId: 'client-hale', status: 'deployed' } });
    await changeStatus(db, amanda, { productId: p, locationId: 'tote-003', from: 'available', to: 'damaged', qty: 1 });
    await retireStock(db, amanda, { productId: p, locationId: 'tote-003', status: 'available', qty: 1, reason: 'Chipped beyond repair', date: '2026-12-14' });

    expect(await product(p)).toEqual({ ownedQty: 5, availableQty: 2 });
    expect(await qty(p, 'tote-003')).toBe(2);
    expect(await qty(p, 'client-hale', 'deployed')).toBe(2);
    expect(await qty(p, 'tote-003', 'damaged')).toBe(1);
  });

  it('a deployed piece can become damaged while still at the client’s home', async () => {
    const p = await createProduct(db, { name: 'Boxwood garland' });
    await addStock(db, amanda, { productId: p, locationId: 'tote-004', qty: 10 });
    await transfer(db, amanda, { productId: p, qty: 3, from: { locationId: 'tote-004', status: 'available' }, to: { locationId: 'client-hale', status: 'deployed' } });
    await changeStatus(db, amanda, { productId: p, locationId: 'client-hale', from: 'deployed', to: 'damaged', qty: 1 });

    expect(await qty(p, 'client-hale', 'deployed')).toBe(2);
    expect(await qty(p, 'client-hale', 'damaged')).toBe(1);
    expect(await product(p)).toEqual({ ownedQty: 10, availableQty: 7 });
  });

  it('cannot move or retire more than is there', async () => {
    const p = await createProduct(db, { name: 'Urn' });
    await addStock(db, amanda, { productId: p, locationId: 'tote-005', qty: 2 });
    await expect(moveStock(db, amanda, { productId: p, fromLocationId: 'tote-005', toLocationId: 'tote-006', qty: 3 })).rejects.toThrow(StockError);
    await expect(retireStock(db, amanda, { productId: p, locationId: 'tote-005', status: 'available', qty: 3, reason: 'x', date: '2026-12-14' })).rejects.toThrow(/Only 2/);
  });
});

describe('retirement keeps history and cost (clarification 2C/2D)', () => {
  it("records FIFO cost through the real database: Amanda's example = $20.00", async () => {
    const p = await createProduct(db, { name: 'Holly pick' });
    const buy = (units: number, cents: number, date: string) =>
      addStock(db, amanda, { productId: p, locationId: 'tote-007', qty: units, acquisition: { source: 'receipt', cost: { state: 'documented', unitCents: cents }, acquiredOn: date } });
    const a = await buy(5, 300, '2026-01-10');
    const b = await buy(3, 500, '2026-03-02');
    await buy(4, 200, '2026-06-20');

    const r = await retireStock(db, amanda, { productId: p, locationId: 'tote-007', status: 'available', qty: 6, reason: 'Faded', date: '2026-12-14' });
    const ret = (await getDoc(doc(db, 'retirements', r))).data()!;
    expect(ret.costRetiredCents).toBe(2000);
    expect(ret.allocation).toEqual([
      { acquisitionId: a, units: 5, unitCents: 300 },
      { acquisitionId: b, units: 1, unitCents: 500 },
    ]);
    expect(ret.reason).toBe('Faded');
    expect(ret.date).toBe('2026-12-14');
    expect(sum(await lots(p))).toBe(12); // purchase lots are never reduced by retirement
    expect(await product(p)).toEqual({ ownedQty: 6, availableQty: 6 });
  });

  it('honors a manual allocation when the origin is known', async () => {
    const p = await createProduct(db, { name: 'Pine bough' });
    await addStock(db, amanda, { productId: p, locationId: 't', qty: 5, acquisition: { source: 'receipt', cost: { state: 'documented', unitCents: 300 }, acquiredOn: '2026-01-10' } });
    const c = await addStock(db, amanda, { productId: p, locationId: 't', qty: 4, acquisition: { source: 'receipt', cost: { state: 'documented', unitCents: 200 }, acquiredOn: '2026-06-20' } });
    const r = await retireStock(db, amanda, { productId: p, locationId: 't', status: 'available', qty: 2, reason: 'Broken', date: '2026-12-14', manual: [{ acquisitionId: c, units: 2 }] });
    const ret = (await getDoc(doc(db, 'retirements', r))).data()!;
    expect(ret.method).toBe('manual');
    expect(ret.costRetiredCents).toBe(400);
  });
});

describe('receipt matched after tote-first cataloging (R03)', () => {
  it('claims unknown-source units without adding stock; excess is reported for placing', async () => {
    const p = await createProduct(db, { name: 'Sunflower stem, long' });
    await addStock(db, amanda, { productId: p, locationId: 'tote-008', qty: 10 }); // from the tote, no receipt yet
    const res = await matchReceipt(db, amanda, { productId: p, units: 12, receiptId: 'r9', lineId: 'l3', acquiredOn: '2026-11-01', cost: { state: 'documented', unitCents: 250 } });

    expect(res).toMatchObject({ matched: 10, excess: 2 });
    expect(await product(p)).toEqual({ ownedQty: 10, availableQty: 10 }); // no double counting
    const l = await lots(p);
    expect(sum(l)).toBe(10);
    expect(l.find((x) => x.source === 'receipt')!.units).toBe(10);
  });

  it('claims a thrift find once its receipt turns up, after no-source pieces, never another receipt’s (Dec 20)', async () => {
    const p = await createProduct(db, { name: 'Unadorned wreath' });
    await addStock(db, amanda, { productId: p, locationId: 'tote-010', qty: 2, acquisition: { source: 'yardSale', cost: { state: 'documented', unitCents: 300 } } });
    await addStock(db, amanda, { productId: p, locationId: 'tote-010', qty: 1 }); // no source yet
    await addStock(db, amanda, { productId: p, locationId: 'tote-010', qty: 4, acquisition: { source: 'receipt', cost: { state: 'documented', unitCents: 800 }, receiptId: 'r1', lineId: 'l1' } });
    const res = await matchReceipt(db, amanda, { productId: p, units: 5, receiptId: 'r11', lineId: 'l1', acquiredOn: '2026-12-01', cost: { state: 'documented', unitCents: 350 } });
    expect(res).toMatchObject({ matched: 3, excess: 2 });
    expect(await product(p)).toEqual({ ownedQty: 7, availableQty: 7 });
    const l = await lots(p);
    expect(l.filter((x) => x.source === 'yardSale' || x.source === 'unknown').reduce((n, x) => n + x.units, 0)).toBe(0);
    expect(l.filter((x) => x.source === 'receipt').map((x) => x.units).sort()).toEqual([3, 4]); // the earlier receipt keeps its 4
  });

  it('re-prices an earlier FIFO retirement once the receipt turns up', async () => {
    const p = await createProduct(db, { name: 'Lavender bunch' });
    await addStock(db, amanda, { productId: p, locationId: 'tote-009', qty: 10 });
    const r = await retireStock(db, amanda, { productId: p, locationId: 'tote-009', status: 'available', qty: 3, reason: 'Crushed', date: '2026-12-01' });
    expect((await getDoc(doc(db, 'retirements', r))).get('unknownCostUnits')).toBe(3);

    await matchReceipt(db, amanda, { productId: p, units: 10, receiptId: 'r10', lineId: 'l1', acquiredOn: '2026-10-15', cost: { state: 'documented', unitCents: 250 } });
    const after = (await getDoc(doc(db, 'retirements', r))).data()!;
    expect(after.unknownCostUnits).toBe(0);
    expect(after.costRetiredCents).toBe(750);
  });

  it('never claims pieces already on a receipt', async () => {
    const p = await createProduct(db, { name: 'Brass candlestick' });
    await addStock(db, amanda, { productId: p, locationId: 't', qty: 2, acquisition: { source: 'receipt', cost: { state: 'documented', unitCents: 700 }, receiptId: 'r0', lineId: 'l0' } });
    const res = await matchReceipt(db, amanda, { productId: p, units: 2, receiptId: 'r', lineId: 'l', acquiredOn: '2026-11-01', cost: { state: 'documented', unitCents: 900 } });
    expect(res).toMatchObject({ matched: 0, excess: 2 });
  });
});

describe('unique pieces and arrangements (D01, D04)', () => {
  it('can only be recorded once', async () => {
    const p = await createProduct(db, { name: 'Handmade winter centerpiece', kind: 'arrangement' });
    await addStock(db, amanda, { productId: p, locationId: 'tote-010', qty: 1, acquisition: { source: 'handmade', cost: { state: 'unknown' } } });
    await expect(addStock(db, amanda, { productId: p, locationId: 'tote-010', qty: 1 })).rejects.toThrow(/only be recorded once/);
  });
});

describe('the ledger is enforced by the database, not just the app', () => {
  it('Michael (viewer) cannot change stock', async () => {
    const p = await createProduct(db, { name: 'Wreath' });
    await addStock(db, amanda, { productId: p, locationId: 't', qty: 1 });
    await expect(addStock(asUser(VIEWER), { email: VIEWER }, { productId: p, locationId: 't', qty: 1 })).rejects.toThrow();
  });

  it('a re-sent operation is refused as a whole (no double counting)', async () => {
    const p = await createProduct(db, { name: 'Moss ball' });
    await addStock(db, amanda, { productId: p, locationId: 't', qty: 4, opId: 'op-fixed' });
    await expect(addStock(db, amanda, { productId: p, locationId: 't', qty: 4, opId: 'op-fixed' })).rejects.toThrow();
    expect(await product(p)).toEqual({ ownedQty: 4, availableQty: 4 });
  });

  it('a quantity change without a ledger entry is refused', async () => {
    const p = await createProduct(db, { name: 'Ribbon' });
    await addStock(db, amanda, { productId: p, locationId: 't', qty: 4 });
    await assertFails(updateDoc(doc(db, 'holdings', holdingId(p, 't', 'available')), { qty: 40, lastOp: 'made-up' }));
    await assertFails(updateDoc(doc(db, 'products', p), { ownedQty: 40, availableQty: 40 }));
  });

  it('a batch that would leave a negative quantity is refused, even if the app check is skipped', async () => {
    const p = await createProduct(db, { name: 'Bell' });
    await addStock(db, amanda, { productId: p, locationId: 't', qty: 1 });
    const batch = writeBatch(db);
    batch.set(doc(db, 'movements', 'op-neg'), { type: 'move', by: EDITOR });
    batch.set(doc(db, 'holdings', holdingId(p, 't', 'available')), { productId: p, locationId: 't', status: 'available', qty: increment(-2), lastOp: 'op-neg' }, { merge: true });
    await assertFails(batch.commit());
  });

  it('ledger entries cannot be edited or deleted', async () => {
    const p = await createProduct(db, { name: 'Lantern' });
    const op = await addStock(db, amanda, { productId: p, locationId: 't', qty: 1 });
    await assertFails(updateDoc(doc(db, 'movements', op), { qty: 99 }));
  });

  it('descriptive product edits need no ledger entry', async () => {
    const p = await createProduct(db, { name: 'Wispy bloom' });
    await updateDoc(doc(db, 'products', p), { name: 'Wispy bloom, blush', designRoles: ['background-stem', 'filler'] });
    expect((await getDoc(doc(db, 'products', p))).get('name')).toBe('Wispy bloom, blush');
  });
});

describe('undoing what a receipt line recorded', () => {
  const receipt = { source: 'receipt' as const, cost: { state: 'documented' as const, unitCents: 24 }, acquiredOn: '2026-12-10', retailer: 'Hobby Lobby', receiptId: 'r9', lineId: 'l9' };

  it('takes placed pieces back out and keeps both ledger entries', async () => {
    const p = await createProduct(db, { name: 'Gold berry stem' });
    const a = await addStock(db, amanda, { productId: p, locationId: 'tote-001', qty: 60, acquisition: receipt });
    await addStock(db, amanda, { productId: p, locationId: 'sorting-table', qty: 40, acquisition: receipt });
    expect(await undoReceiptLot(db, amanda, { lotId: a })).toBe(60);
    expect(await product(p)).toEqual({ ownedQty: 40, availableQty: 40 });
    expect(await qty(p, 'tote-001')).toBe(0);
    expect(sum(await lots(p))).toBe(40);
    const mv = await getDocs(query(collection(db, 'movements'), where('productId', '==', p)));
    expect(mv.docs.map((d) => d.get('type')).sort()).toEqual(['intake', 'intake', 'undo']);
    expect(await undoReceiptLot(db, amanda, { lotId: a })).toBe(0); // already undone: nothing happens
  });

  it('refuses when the pieces have moved since, and writes nothing', async () => {
    const p = await createProduct(db, { name: 'Ivory ribbon' });
    const a = await addStock(db, amanda, { productId: p, locationId: 'tote-002', qty: 10, acquisition: receipt });
    await moveStock(db, amanda, { productId: p, qty: 3, fromLocationId: 'tote-002', toLocationId: 'tote-003' });
    await expect(undoReceiptLot(db, amanda, { lotId: a })).rejects.toBeInstanceOf(UndoBlocked);
    expect(await product(p)).toEqual({ ownedQty: 10, availableQty: 10 });
  });

  it('a matched receipt goes back to unknown source without touching stock', async () => {
    const p = await createProduct(db, { name: 'Velvet bow' });
    await addStock(db, amanda, { productId: p, locationId: 'tote-004', qty: 8 });
    const m = await matchReceipt(db, amanda, { productId: p, units: 5, receiptId: 'r9', lineId: 'l9', acquiredOn: '2026-12-10', cost: { state: 'documented', unitCents: 300 } });
    expect(await undoReceiptLot(db, amanda, { lotId: m.opId })).toBe(5);
    const after = await lots(p);
    expect(after.every((l) => l.source === 'unknown')).toBe(true);
    expect(sum(after)).toBe(8);
    expect(await product(p)).toEqual({ ownedQty: 8, availableQty: 8 });
  });
});

describe('correcting pieces entered without a receipt (Dec 20)', () => {
  it('fixes a total typed as a per-piece price, and the source; receipt pieces are refused', async () => {
    const p = await createProduct(db, { name: 'Blush pink wildflower spray' });
    await addStock(db, amanda, { productId: p, locationId: 't', qty: 4, acquisition: { source: 'unknown', cost: { state: 'documented', unitCents: 2000 } } });
    const lot = (await getDocs(query(collection(db, 'acquisitions'), where('productId', '==', p)))).docs[0]!;
    await revalueLot(db, amanda, { lotId: lot.id, source: 'yardSale', cost: { state: 'documented', unitCents: 500 } });
    const after = await getDoc(doc(db, 'acquisitions', lot.id));
    expect(after.get('cost')).toEqual({ state: 'documented', unitCents: 500 });
    expect(after.get('source')).toBe('yardSale');
    expect(after.get('units')).toBe(4);

    await addStock(db, amanda, { productId: p, locationId: 't', qty: 1, acquisition: { source: 'receipt', cost: { state: 'documented', unitCents: 700 }, receiptId: 'r', lineId: 'l' } });
    const rLot = (await getDocs(query(collection(db, 'acquisitions'), where('receiptId', '==', 'r')))).docs[0]!;
    await expect(revalueLot(db, amanda, { lotId: rLot.id, source: 'unknown', cost: { state: 'unknown' } })).rejects.toThrow(/receipt/);
  });
});
