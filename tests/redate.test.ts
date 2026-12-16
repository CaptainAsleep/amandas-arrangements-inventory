import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, where, type Firestore } from 'firebase/firestore';
import { addStock, createProduct, redateLots, redateReceiptLots, retireStock, type Actor } from '../src/domain/stock';

const PROJECT = 'demo-amandas-inventory';
const EDITOR = 'amanda@example.com';
const VIEWER = 'michael@example.com';
const amanda: Actor = { email: EDITOR };

let env: RulesTestEnvironment;
let db: Firestore;

const asUser = (email: string) =>
  env.authenticatedContext(email.replace(/\W/g, '-'), { email, email_verified: true }).firestore() as unknown as Firestore;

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


async function lotsOf(productId: string) {
  const s = await getDocs(query(collection(db, 'acquisitions'), where('productId', '==', productId)));
  return s.docs.map((d) => ({ id: d.id, acquiredOn: d.get('acquiredOn') as string | null, units: d.get('units') as number }));
}
async function retirementsOf(productId: string) {
  const s = await getDocs(query(collection(db, 'retirements'), where('productId', '==', productId)));
  return s.docs.map((d) => d.data());
}

describe('fixing purchase dates (Amanda, Dec 16)', () => {
  it('a hand-entered date can be corrected; FIFO retirements are re-priced; nothing else changes', async () => {
    const p = await createProduct(db, { name: 'Gold vase' });
    const older = await addStock(db, amanda, { productId: p, locationId: 'tote-001', qty: 2, acquisition: { source: 'oldStock', cost: { state: 'documented', unitCents: 1000 }, acquiredOn: '2026-03-01' } });
    const newer = await addStock(db, amanda, { productId: p, locationId: 'tote-001', qty: 2, acquisition: { source: 'oldStock', cost: { state: 'documented', unitCents: 3000 }, acquiredOn: '2026-06-01' } });
    await retireStock(db, amanda, { productId: p, locationId: 'tote-001', status: 'available', qty: 1, reason: 'Lost', date: '2026-12-01' });
    expect((await retirementsOf(p))[0]!.costRetiredCents).toBe(1000);

    // The $10 purchase was really later than the $30 one.
    expect(await redateLots(db, amanda, { lotIds: [older], acquiredOn: '2026-09-01' })).toBe(1);
    const after = await lotsOf(p);
    expect(after.find((l) => l.id === older)).toMatchObject({ acquiredOn: '2026-09-01', units: 2 });
    expect(after.find((l) => l.id === newer)).toMatchObject({ acquiredOn: '2026-06-01', units: 2 });
    expect((await retirementsOf(p))[0]!.costRetiredCents).toBe(3000);
    const p2 = await getDoc(doc(db, 'products', p));
    expect([p2.get('ownedQty'), p2.get('availableQty')]).toEqual([3, 3]);

    // Back to unknown; the same date again changes nothing.
    await redateLots(db, amanda, { lotIds: [older], acquiredOn: null });
    expect((await lotsOf(p)).find((l) => l.id === older)!.acquiredOn).toBeNull();
    expect(await redateLots(db, amanda, { lotIds: [older], acquiredOn: null })).toBe(0);
    const mv = await getDocs(query(collection(db, 'movements'), where('type', '==', 'redate')));
    expect(mv.size).toBe(2);
  });

  it('a corrected receipt date carries to every purchase from that receipt, across items', async () => {
    const a = await createProduct(db, { name: 'Berry stem' });
    const b = await createProduct(db, { name: 'Urn' });
    const r = { source: 'receipt' as const, cost: { state: 'documented' as const, unitCents: 399 }, acquiredOn: '2026-11-02', retailer: 'Hobby Lobby', receiptId: 'r1' };
    await addStock(db, amanda, { productId: a, locationId: 'tote-001', qty: 2, acquisition: { ...r, lineId: 'l1' } });
    await addStock(db, amanda, { productId: b, locationId: 'tote-001', qty: 1, acquisition: { ...r, lineId: 'l2' } });
    await addStock(db, amanda, { productId: b, locationId: 'tote-001', qty: 1, acquisition: { ...r, receiptId: 'r2', lineId: 'l1', acquiredOn: '2026-10-01' } });
    expect(await redateReceiptLots(db, amanda, 'r1', '2026-11-20')).toBe(2);
    expect((await lotsOf(a)).map((l) => l.acquiredOn)).toEqual(['2026-11-20']);
    expect((await lotsOf(b)).map((l) => l.acquiredOn).sort()).toEqual(['2026-10-01', '2026-11-20']);
  });

  it('a viewer can’t change dates', async () => {
    const p = await createProduct(db, { name: 'Gold vase' });
    const lot = await addStock(db, amanda, { productId: p, locationId: 'tote-001', qty: 1 });
    await assertFails(redateLots(asUser(VIEWER), { email: VIEWER }, { lotIds: [lot], acquiredOn: '2026-01-01' }));
  });
});
