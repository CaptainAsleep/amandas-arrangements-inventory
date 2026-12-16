/**
 * MVP acceptance walkthrough (requirements v0.2), steps 1–3, run against the
 * Firestore emulator through the same operations the screens use.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, where, type Firestore } from 'firebase/firestore';
import { addLine, classifyLine, createReceipt, matchLineToStock, placeFromLine, type ReceiptDoc } from '../src/data/receiptOps';
import { addStock, createProduct, moveStock } from '../src/domain/stock';
import { lineState, type ReceiptLine } from '../src/domain/receipts';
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
async function line(rid: string, lid: string): Promise<ReceiptLine> {
  return { id: lid, ...((await getDoc(doc(db, 'receipts', rid, 'lines', lid))).data() as Omit<ReceiptLine, 'id'>) };
}
async function qty(p: string, loc: string) {
  const s = await getDoc(doc(db, 'holdings', holdingId(p, loc, 'available')));
  return s.exists() ? s.get('qty') : 0;
}

const base = { itemNumber: '', regularPriceCents: null, lineDiscountCents: null, lineTotalCents: null };

describe('acceptance walkthrough', () => {
  it('steps 1–3: 2×50-pack receipt with tape and a gift → 100 placed 60/40 → moved → repeat purchase of 20 → 120', async () => {
    // Step 1: enter the receipt
    const rid = await createReceipt(db, { retailer: 'Hobby Lobby', date: '2026-12-01', taxCents: 264, totalCents: 4661 });
    const ornaments = await addLine(db, rid, 1, { ...base, description: 'Glass ornaments 50pk', purchaseQty: 2, actualPriceCents: 1199, class: 'inventory', expectedUnits: 100 });
    const tape = await addLine(db, rid, 2, { ...base, description: 'Packing tape', purchaseQty: 1, actualPriceCents: 499, class: 'inventory', expectedUnits: 1 });
    const gift = await addLine(db, rid, 3, { ...base, description: 'Scented candle (gift)', purchaseQty: 1, actualPriceCents: 1500, class: 'inventory', expectedUnits: 1 });
    await classifyLine(db, rid, await line(rid, tape), 'supplies');
    await classifyLine(db, rid, await line(rid, gift), 'personal');
    expect(lineState(await line(rid, tape))).toBe('resolved');
    expect(lineState(await line(rid, gift))).toBe('resolved');

    // Step 2: 60 into a tote, 40 staged on the table
    const p = await createProduct(db, { name: 'Gold glass ornament' });
    const r = await receipt(rid);
    await placeFromLine(db, amanda, r, await line(rid, ornaments), p, [
      { locationId: 'tote-001', qty: 60, status: 'available' },
      { locationId: 'sorting-table', qty: 40, status: 'available' },
    ]);
    // "Close and reopen": read everything fresh
    const l = await line(rid, ornaments);
    expect(l.recordedUnits).toBe(100);
    expect(lineState(l)).toBe('resolved');
    expect((await getDoc(doc(db, 'products', p))).get('ownedQty')).toBe(100);
    // Only ornaments entered decorative inventory
    expect((await getDocs(collection(db, 'products'))).size).toBe(1);
    const lots = await getDocs(query(collection(db, 'acquisitions'), where('productId', '==', p)));
    // $23.98 over 100 pieces: about 24¢ each, and the lots add up to exactly what was paid (brief §8, Dec 16).
    expect(lots.docs.every((d) => [23, 24].includes(d.get('cost').unitCents) && d.get('receiptId') === rid)).toBe(true);
    expect(lots.docs.reduce((n, d) => n + d.get('units') * d.get('cost').unitCents, 0)).toBe(2398);

    // Step 3: move the staged 40 to a second tote; another purchase of 20 identical ornaments
    await moveStock(db, amanda, { productId: p, fromLocationId: 'sorting-table', toLocationId: 'tote-002', qty: 40 });
    const rid2 = await createReceipt(db, { retailer: 'Michaels', date: '2026-12-10' });
    const l2 = await addLine(db, rid2, 1, { ...base, description: 'Glass ornament 20pk', purchaseQty: 1, actualPriceCents: 899, class: 'inventory', expectedUnits: 20 });
    await placeFromLine(db, amanda, await receipt(rid2), await line(rid2, l2), p, [{ locationId: 'tote-002', qty: 20, status: 'available' }]);

    expect((await getDoc(doc(db, 'products', p))).get('ownedQty')).toBe(120);
    expect(await qty(p, 'tote-001')).toBe(60);
    expect(await qty(p, 'tote-002')).toBe(60);
    const all = await getDocs(query(collection(db, 'acquisitions'), where('productId', '==', p)));
    expect(new Set(all.docs.map((d) => d.get('receiptId')))).toEqual(new Set([rid, rid2])); // two purchase histories
  });

  it('a partly placed line resumes with exactly what remains (R02)', async () => {
    const rid = await createReceipt(db, { retailer: 'Target', date: '2026-12-02' });
    const lid = await addLine(db, rid, 1, { ...base, description: 'Pine picks', purchaseQty: 12, actualPriceCents: 299, class: 'inventory', expectedUnits: 12 });
    const p = await createProduct(db, { name: 'Pine pick' });
    await placeFromLine(db, amanda, await receipt(rid), await line(rid, lid), p, [{ locationId: 'tote-003', qty: 5, status: 'available' }]);
    const l = await line(rid, lid);
    expect(lineState(l)).toBe('partial');
    expect(l.expectedUnits - l.recordedUnits).toBe(7);
  });

  it('R03: a receipt found after tote-first cataloging claims those pieces instead of adding more', async () => {
    const p = await createProduct(db, { name: 'Sunflower stem' });
    await addStock(db, amanda, { productId: p, locationId: 'tote-004', qty: 10 }); // cataloged from the tote
    const rid = await createReceipt(db, { retailer: 'Hobby Lobby', date: '2026-10-01' });
    const lid = await addLine(db, rid, 1, { ...base, description: 'Sunflower stem', purchaseQty: 12, actualPriceCents: 350, class: 'inventory', expectedUnits: 12 });

    const res = await matchLineToStock(db, amanda, await receipt(rid), await line(rid, lid), p, 12);
    expect(res).toEqual({ matched: 10, excess: 2 });
    expect((await line(rid, lid)).recordedUnits).toBe(10);
    expect((await getDoc(doc(db, 'products', p))).get('ownedQty')).toBe(10); // no double counting

    // The 2 not found yet stay on the checklist until they turn up
    expect(lineState(await line(rid, lid))).toBe('partial');
  });
});
