/**
 * Correcting a receipt line that was read wrong (Michael, Dec 16): the
 * quantity goes down or up, or the line is deleted, before or after its
 * pieces were placed. Against the Firestore emulator, through the same
 * operations the correction sheet uses.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, where, type Firestore } from 'firebase/firestore';
import { addLine, correctionNeedsUndo, correctLine, createReceipt, placeFromLine, removeLine, type ReceiptDoc } from '../src/data/receiptOps';
import { createProduct, moveStock } from '../src/domain/stock';
import type { ReceiptLine } from '../src/domain/receipts';
import { holdingId } from '../src/domain/types';

const EDITOR = 'amanda@example.com';
let env: RulesTestEnvironment;
let db: Firestore;
const amanda = { email: EDITOR };

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-amandas-inventory',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'members', EDITOR), { role: 'editor' });
  });
  db = env.authenticatedContext('amanda', { email: EDITOR, email_verified: true }).firestore() as unknown as Firestore;
});

async function receipt(id: string): Promise<ReceiptDoc> {
  return { id, ...((await getDoc(doc(db, 'receipts', id))).data() as Omit<ReceiptDoc, 'id'>) };
}
async function lineOf(rid: string, id: string): Promise<ReceiptLine> {
  const s = await getDoc(doc(db, 'receipts', rid, 'lines', id));
  return { id, ...(s.data() as Omit<ReceiptLine, 'id'>) };
}
async function owned(p: string): Promise<number> {
  return (await getDoc(doc(db, 'products', p))).get('ownedQty') as number;
}
async function held(p: string, loc: string): Promise<number> {
  const s = await getDoc(doc(db, 'holdings', holdingId(p, loc, 'available')));
  return s.exists() ? (s.get('qty') as number) : 0;
}
async function lots(rid: string, lineId: string): Promise<{ units: number; cents: number }> {
  const s = await getDocs(query(collection(db, 'acquisitions'), where('receiptId', '==', rid), where('lineId', '==', lineId)));
  let units = 0;
  let cents = 0;
  for (const d of s.docs) {
    const u = d.get('units') as number;
    if (!u) continue;
    units += u;
    cents += u * (d.get('cost').unitCents as number);
  }
  return { units, cents };
}

/** Nine read, $2.00 each, $18.00, into a fresh tote. */
async function nineRead() {
  const rid = await createReceipt(db, { retailer: 'At Home', date: '2026-12-15' });
  const lineId = await addLine(db, rid, 1, {
    description: 'RED BERRY PICK',
    itemNumber: '',
    purchaseQty: 9,
    expectedUnits: 9,
    actualPriceCents: 200,
    regularPriceCents: null,
    lineDiscountCents: null,
    lineTotalCents: null,
    class: 'inventory',
  });
  await setDoc(doc(db, 'locations', 'tote-001'), { kind: 'tote', code: '001', label: '', status: 'active' });
  return { rid, lineId, tote: 'tote-001' };
}

describe('correcting a line before anything is placed', () => {
  it('9 → 6 and 6 → 9 just change the line', async () => {
    const { rid, lineId } = await nineRead();
    const line = await lineOf(rid, lineId);
    expect(correctionNeedsUndo(line, { purchaseQty: 6, expectedUnits: 6 })).toBe(false);
    expect(await correctLine(db, amanda, rid, line, { purchaseQty: 6, expectedUnits: 6 })).toBe(0);
    expect(await lineOf(rid, lineId)).toMatchObject({ purchaseQty: 6, expectedUnits: 6, recordedUnits: 0 });
    await correctLine(db, amanda, rid, await lineOf(rid, lineId), { purchaseQty: 9, expectedUnits: 9 });
    expect(await lineOf(rid, lineId)).toMatchObject({ purchaseQty: 9, expectedUnits: 9 });
  });

  it('deletes a line with nothing placed', async () => {
    const { rid, lineId } = await nineRead();
    expect(await removeLine(db, amanda, rid, await lineOf(rid, lineId))).toBe(0);
    expect((await getDoc(doc(db, 'receipts', rid, 'lines', lineId))).exists()).toBe(false);
  });
});

describe('correcting a line after its pieces were placed', () => {
  it('9 placed, really 6: the nine come back out, then six place at the corrected price', async () => {
    const { rid, lineId, tote } = await nineRead();
    const p = await createProduct(db, { name: 'Red berry pick' });
    await placeFromLine(db, amanda, await receipt(rid), await lineOf(rid, lineId), p, [{ locationId: tote, qty: 9, status: 'available' }]);
    expect(await owned(p)).toBe(9);

    const line = await lineOf(rid, lineId);
    // Description-only fixes never disturb placed pieces.
    expect(correctionNeedsUndo(line, { description: 'RED BERRY PICK 12IN' })).toBe(false);
    expect(correctionNeedsUndo(line, { purchaseQty: 6, expectedUnits: 6 })).toBe(true);

    expect(await correctLine(db, amanda, rid, line, { purchaseQty: 6, expectedUnits: 6 })).toBe(9);
    expect(await owned(p)).toBe(0);
    expect(await held(p, tote)).toBe(0);
    expect(await lineOf(rid, lineId)).toMatchObject({ purchaseQty: 6, expectedUnits: 6, recordedUnits: 0 });

    await placeFromLine(db, amanda, await receipt(rid), await lineOf(rid, lineId), p, [{ locationId: tote, qty: 6, status: 'available' }]);
    expect(await owned(p)).toBe(6);
    expect(await held(p, tote)).toBe(6);
    expect(await lots(rid, lineId)).toEqual({ units: 6, cents: 1200 });
  });

  it('6 placed, really 9: re-placing all nine keeps costs exact (no $0 pieces)', async () => {
    const { rid, lineId, tote } = await nineRead();
    await correctLine(db, amanda, rid, await lineOf(rid, lineId), { purchaseQty: 6, expectedUnits: 6 });
    const p = await createProduct(db, { name: 'Red berry pick' });
    await placeFromLine(db, amanda, await receipt(rid), await lineOf(rid, lineId), p, [{ locationId: tote, qty: 6, status: 'available' }]);

    expect(await correctLine(db, amanda, rid, await lineOf(rid, lineId), { purchaseQty: 9, expectedUnits: 9 })).toBe(6);
    await placeFromLine(db, amanda, await receipt(rid), await lineOf(rid, lineId), p, [{ locationId: tote, qty: 9, status: 'available' }]);
    expect(await owned(p)).toBe(9);
    expect(await lots(rid, lineId)).toEqual({ units: 9, cents: 1800 });
  });

  it('deletes a placed line, taking its pieces back out', async () => {
    const { rid, lineId, tote } = await nineRead();
    const p = await createProduct(db, { name: 'Red berry pick' });
    await placeFromLine(db, amanda, await receipt(rid), await lineOf(rid, lineId), p, [{ locationId: tote, qty: 9, status: 'available' }]);
    expect(await removeLine(db, amanda, rid, await lineOf(rid, lineId))).toBe(9);
    expect(await owned(p)).toBe(0);
    expect((await getDoc(doc(db, 'receipts', rid, 'lines', lineId))).exists()).toBe(false);
  });

  it('refuses and changes nothing when the placed pieces have since moved', async () => {
    const { rid, lineId, tote } = await nineRead();
    await setDoc(doc(db, 'locations', 'tote-002'), { kind: 'tote', code: '002', label: '', status: 'active' });
    const p = await createProduct(db, { name: 'Red berry pick' });
    await placeFromLine(db, amanda, await receipt(rid), await lineOf(rid, lineId), p, [{ locationId: tote, qty: 9, status: 'available' }]);
    await moveStock(db, amanda, { productId: p, fromLocationId: tote, toLocationId: 'tote-002', qty: 4 });

    await expect(correctLine(db, amanda, rid, await lineOf(rid, lineId), { purchaseQty: 6, expectedUnits: 6 })).rejects.toThrow();
    expect(await lineOf(rid, lineId)).toMatchObject({ purchaseQty: 9, expectedUnits: 9, recordedUnits: 9 });
    expect(await owned(p)).toBe(9);
  });
});

describe('confirming a repeat the app set aside (Dec 16)', () => {
  it('marks both readings as her decision without changing which one is set aside', async () => {
    const { confirmOverlap } = await import('../src/data/taskOps');
    const rid = await createReceipt(db, { retailer: 'At Home', date: '2026-12-15' });
    const base = { description: 'BOW', itemNumber: '', purchaseQty: 1, expectedUnits: 1, actualPriceCents: 500, regularPriceCents: null, lineDiscountCents: null, lineTotalCents: null, class: 'inventory' as const };
    const a = await addLine(db, rid, 1, base);
    const b = await addLine(db, rid, 2, base);
    const overlap = (other: string) => ({ otherLineId: other, state: 'auto', seam: [1, 2], why: 'cut off at photo edge' });
    await setDoc(doc(db, 'receipts', rid, 'lines', a), { overlap: overlap(b), excluded: true }, { merge: true });
    await setDoc(doc(db, 'receipts', rid, 'lines', b), { overlap: overlap(a), excluded: false }, { merge: true });

    await confirmOverlap(db, rid, await lineOf(rid, b), await lineOf(rid, a));
    expect(await lineOf(rid, a)).toMatchObject({ excluded: true, overlap: { state: 'countOnce', otherLineId: b } });
    expect(await lineOf(rid, b)).toMatchObject({ excluded: false, overlap: { state: 'countOnce', otherLineId: a } });
  });
});
