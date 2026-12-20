import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, where, type Firestore } from 'firebase/firestore';
import { addStock, createProduct, moveArrangement, retireStock, transfer, undoReceiptLot, type Actor } from '../src/domain/stock';
import { countsAvailable, holdingId, isArrangementId } from '../src/domain/types';
import { createArrangement, createTote } from '../src/data/ops';
import { arrangementWhere, summarizeArrangement, wherePieces, type HoldingRow, type Location, type Place, type Product } from '../src/data/model';
import { byLocation, facetValues, searchableText, type SearchContext } from '../src/domain/search';
import { STARTER_VOCAB } from '../src/domain/vocab';

const PROJECT = 'demo-amandas-inventory';
const EDITOR = 'amanda@example.com';
const VIEWER = 'michael@example.com';
const amanda: Actor = { email: EDITOR };

let env: RulesTestEnvironment;
let db: Firestore;

const asUser = (email: string) =>
  env.authenticatedContext(email.replace(/\W/g, '-'), { email, email_verified: true }).firestore() as unknown as Firestore;

async function counts(id: string) {
  const s = await getDoc(doc(db, 'products', id));
  return { owned: s.get('ownedQty') as number, available: s.get('availableQty') as number };
}
async function qty(productId: string, loc: string) {
  const s = await getDoc(doc(db, 'holdings', holdingId(productId, loc, 'available')));
  return s.exists() ? (s.get('qty') as number) : 0;
}
async function snapshot() {
  const [h, l] = await Promise.all([getDocs(collection(db, 'holdings')), getDocs(collection(db, 'locations'))]);
  const holdings = h.docs.map((d) => ({ id: d.id, ...d.data() }) as HoldingRow).filter((x) => x.qty > 0);
  const locations = l.docs.map((d) => ({ id: d.id, ...d.data() }) as Location);
  return { holdings, locationById: new Map(locations.map((x) => [x.id, x])) };
}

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

const receipt = (lineId: string, unitCents = 399) => ({
  source: 'receipt' as const,
  cost: { state: 'documented' as const, unitCents },
  acquiredOn: '2026-12-01',
  retailer: 'Hobby Lobby',
  receiptId: 'r1',
  lineId,
});

describe('arrangements (Amanda, Dec 16)', () => {
  it('ids mark arrangements, and pieces in one are owned but not available individually', () => {
    expect(isArrangementId('arr-123')).toBe(true);
    expect(isArrangementId('tote-012')).toBe(false);
    expect(countsAvailable('tote-001', 'available')).toBe(true);
    expect(countsAvailable('arr-1', 'available')).toBe(false);
    expect(countsAvailable('tote-001', 'damaged')).toBe(false);
  });

  it('the receipt test: 2 berry stems into a new arrangement at home, the vase weeks later, nothing else cataloged', async () => {
    const centerpiece = await createArrangement(db, { name: 'Christmas Centerpiece', within: { kind: 'home' }, seasons: ['winter'] });
    const arr = (await getDoc(doc(db, 'locations', centerpiece))).data()!;
    expect(arr).toMatchObject({ kind: 'arrangement', label: 'Christmas Centerpiece', catalog: 'partial', within: { kind: 'home' }, status: 'active' });

    const stem = await createProduct(db, { name: 'Red berry stem' });
    await addStock(db, amanda, { productId: stem, locationId: centerpiece, qty: 2, acquisition: receipt('l1') });
    expect(await counts(stem)).toEqual({ owned: 2, available: 0 });

    // Weeks later: the vase's receipt, into the same arrangement.
    const vase = await createProduct(db, { name: 'Gold urn vase' });
    await addStock(db, amanda, { productId: vase, locationId: centerpiece, qty: 1, acquisition: receipt('l2', 2499) });
    const { holdings } = await snapshot();
    expect(summarizeArrangement(centerpiece, holdings, new Map())).toMatchObject({ pieces: 3, kinds: 2 });

    // Receipt pieces placed in an arrangement can still be undone, with cost history intact.
    const lot = (await getDocs(query(collection(db, 'acquisitions'), where('productId', '==', vase)))).docs[0]!;
    await undoReceiptLot(db, amanda, { lotId: lot.id });
    expect(await counts(vase)).toEqual({ owned: 0, available: 0 });
  });

  it('12 identical stems: 6 loose in Tote 001, 2 in a centerpiece at home, 4 in an urn stored in Tote 012', async () => {
    const t1 = await createTote(db, []);
    const t12 = (await createTote(db, [{ kind: 'tote', code: '011' } as Location])).id;
    expect(t12).toBe('tote-012');
    const centerpiece = await createArrangement(db, { name: 'Christmas Centerpiece', within: { kind: 'home' } });
    const urn = await createArrangement(db, { name: 'Winter Urn', within: { kind: 'location', id: t12 } });
    const stem = await createProduct(db, { name: 'Red berry stem' });

    await addStock(db, amanda, { productId: stem, locationId: t1.id, qty: 12, acquisition: receipt('l1') });
    await transfer(db, amanda, { productId: stem, qty: 2, from: { locationId: t1.id, status: 'available' }, to: { locationId: centerpiece, status: 'available' } });
    await transfer(db, amanda, { productId: stem, qty: 4, from: { locationId: t1.id, status: 'available' }, to: { locationId: urn, status: 'available' } });
    expect(await counts(stem)).toEqual({ owned: 12, available: 6 });

    // Cost and purchase history counted once: still one lot of 12, untouched by moves.
    const lots = await getDocs(query(collection(db, 'acquisitions'), where('productId', '==', stem)));
    expect(lots.docs.map((d) => d.get('units'))).toEqual([12]);

    // Search shows all three placements, and the urn's stems are found in Tote 012.
    const { holdings, locationById } = await snapshot();
    const places = new Map<string, Place>();
    expect(holdings.filter((h) => h.productId === stem).map((h) => wherePieces(h.locationId, locationById, places).name).sort()).toEqual([
      'In Christmas Centerpiece',
      'In Winter Urn',
      'Tote 001',
    ]);
    const product = { id: stem, name: 'Red berry stem', description: '', status: 'active', ownedQty: 12, availableQty: 6 } as Product;
    const ctx: SearchContext = {
      vocab: STARTER_VOCAB,
      holdingsByProduct: new Map([[stem, holdings.filter((h) => h.productId === stem)]]),
      locationById,
      places: [],
      placeById: places,
      isDraft: () => false,
    };
    expect(facetValues(product, 'locations', ctx)).toContain(t12);
    expect(searchableText(product, ctx)).toContain('tote 012');
    const sections = byLocation([product], ctx);
    expect(sections.map((s) => [s.location?.label || s.location?.code, s.items[0]!.qty, s.items[0]!.available])).toEqual([
      ['001', 6, 6],
      ['Christmas Centerpiece', 2, 0],
      ['Winter Urn', 4, 0],
    ]);

    // Moving the urn out of Tote 012 moves its 4 stems with it: no stock writes.
    await moveArrangement(db, amanda, { arrangementId: urn, from: { kind: 'location', id: t12 }, to: { kind: 'home' } });
    expect(await qty(stem, urn)).toBe(4);
    expect(await counts(stem)).toEqual({ owned: 12, available: 6 });
    const after = await snapshot();
    expect(arrangementWhere(after.locationById.get(urn)!, after.locationById)).toBe('On display at home');
    const ctx2 = { ...ctx, locationById: after.locationById };
    expect(facetValues(product, 'locations', ctx2)).not.toContain(t12);
    const mv = await getDocs(query(collection(db, 'movements'), where('type', '==', 'arrangementMove')));
    expect(mv.size).toBe(1);

    // Taking 1 stem out of the centerpiece makes it available individually again.
    await transfer(db, amanda, { productId: stem, qty: 1, from: { locationId: centerpiece, status: 'available' }, to: { locationId: t1.id, status: 'available' } });
    expect(await counts(stem)).toEqual({ owned: 12, available: 7 });

    // Retiring a piece from inside an arrangement doesn't touch the available count.
    await retireStock(db, amanda, { productId: stem, locationId: urn, status: 'available', qty: 1, reason: 'Damaged beyond repair', date: '2026-12-16' });
    expect(await counts(stem)).toEqual({ owned: 11, available: 7 });
  });

  it('a tote can hold arrangements and loose pieces; an arrangement can’t go inside another', async () => {
    const t = await createTote(db, []);
    const a = await createArrangement(db, { name: 'Mantel garland', within: { kind: 'location', id: t.id } });
    const b = await createArrangement(db, { name: 'Tablescape', within: { kind: 'home' } });
    await expect(moveArrangement(db, amanda, { arrangementId: b, from: { kind: 'home' }, to: { kind: 'location', id: a } })).rejects.toThrow(/another arrangement/);
  });

  it('a viewer can’t make or move arrangements', async () => {
    const a = await createArrangement(db, { name: 'Wreath', within: { kind: 'home' } });
    const viewer = asUser(VIEWER);
    await assertFails(createArrangement(viewer, { name: 'Nope', within: { kind: 'home' } }));
    await assertFails(moveArrangement(viewer, { email: VIEWER }, { arrangementId: a, from: { kind: 'home' }, to: { kind: 'location', id: 'tote-001' } }));
  });
});

describe('new totes never overwrite a renamed one (Dec 20)', () => {
  it('skips the number a renamed tote still holds, even with a stale list', async () => {
    const t1 = await createTote(db, []);
    const t2 = await createTote(db, [{ ...t1 }]);
    expect(t2.id).toBe('tote-002');
    await setDoc(doc(db, 'locations', t2.id), { code: 'CW01', label: 'Christmas wreaths' }, { merge: true });
    const renamed = { ...t2, code: 'CW01' };
    const t3 = await createTote(db, [t1, renamed]);
    expect(t3.id).toBe('tote-003');
    // A list that doesn't know about the rename at all still can't clobber it.
    const t4 = await createTote(db, [t1]);
    expect(t4.id).not.toBe('tote-002');
    const kept = await getDoc(doc(db, 'locations', 'tote-002'));
    expect(kept.get('code')).toBe('CW01');
    expect(kept.get('label')).toBe('Christmas wreaths');
  });
});
