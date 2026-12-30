import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, type Firestore } from 'firebase/firestore';
import { addStock, createProduct, moveArrangement, transfer, type Actor } from '../src/domain/stock';
import type { Acquisition } from '../src/domain/types';
import { createArrangement, createReserve, createTote, deleteTote, removeTotePhoto, updateReserve } from '../src/data/ops';
import { purchaseLines, toteCodeProblem, totePhotos, type Location } from '../src/data/model';
import { firebaseBackend } from '../src/media/firebaseBackend';
import type { QueuedPhoto, StoredPhoto } from '../src/media/queue';

const EDITOR = 'amanda@example.com';
const amanda: Actor = { email: EDITOR };
let env: RulesTestEnvironment;
let db: Firestore;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-amandas-inventory',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(async () => {
  await env?.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'members', EDITOR), { role: 'editor' });
  });
  db = env.authenticatedContext('amanda', { email: EDITOR, email_verified: true }).firestore() as unknown as Firestore;
});

const read = async (id: string) => ({ id, ...(await getDoc(doc(db, 'locations', id))).data() }) as Location;

describe('deleting a tote', () => {
  it('refuses while pieces, an arrangement or a reserve container are in it', async () => {
    const a = await createTote(db, []);
    const b = await createTote(db, [a]);
    const p = await createProduct(db, { name: 'Christmas grapes' });
    await addStock(db, amanda, { productId: p, locationId: a.id, qty: 11 });
    await expect(deleteTote(db, a.id)).rejects.toThrow(/still something/);
    await transfer(db, amanda, { productId: p, qty: 11, from: { locationId: a.id, status: 'available' }, to: { locationId: b.id, status: 'available' } });

    const arr = await createArrangement(db, { name: 'Centerpiece', within: { kind: 'location', id: a.id } });
    await expect(deleteTote(db, a.id)).rejects.toThrow(/still something/);
    await moveArrangement(db, amanda, { arrangementId: arr, from: { kind: 'location', id: a.id }, to: { kind: 'location', id: b.id } });

    const r = await createReserve(db, { name: 'Loose berries', notes: '', where: { kind: 'location', id: a.id } });
    await expect(deleteTote(db, a.id)).rejects.toThrow(/still something/);
    await updateReserve(db, r, { where: { kind: 'location', id: b.id } });

    await deleteTote(db, a.id);
    expect((await read(a.id)).status).toBe('retired');
  });

  it('frees its name, but a new tote never lands on the old record', async () => {
    const a = await createTote(db, []);
    await deleteTote(db, a.id);
    const gone = await read(a.id);
    expect(toteCodeProblem('001', [gone], 'tote-002')).toBeNull();
    expect((await createTote(db, [gone])).id).not.toBe(a.id);
  });
});

describe('a tote keeps each photo as it fills', () => {
  const photo = (id: string, takenAt: string) =>
    ({ id, original: `${id}.jpg`, preview: null, thumb: null, contentType: 'image/jpeg', width: null, height: null, bytes: 1, takenAt }) as StoredPhoto;
  it('shows every layer newest first, and can take one off', async () => {
    const t = await createTote(db, []);
    const save = (p: StoredPhoto) => firebaseBackend(db, null as never).commit({ target: { kind: 'location', docId: t.id }, mode: 'replace' } as QueuedPhoto, p);
    for (const p of [photo('bottom', '2026-12-29T10:00:00Z'), photo('middle', '2026-12-29T11:00:00Z'), photo('top', '2026-12-29T12:00:00Z')]) await save(p);
    const ids = async () => totePhotos(await read(t.id)).map((p) => p.id);
    expect(await ids()).toEqual(['top', 'middle', 'bottom']);
    await removeTotePhoto(db, t.id, 'middle');
    expect(await ids()).toEqual(['top', 'bottom']);
    await removeTotePhoto(db, t.id, 'top');
    expect(await ids()).toEqual(['bottom']);
    expect((await read(t.id)).photo?.id).toBe('bottom');
    await removeTotePhoto(db, t.id, 'bottom');
    expect(await ids()).toEqual([]);
  });
});

describe('purchase history lines', () => {
  const lot = (id: string, units: number, x: Partial<Acquisition> = {}): Acquisition => ({
    id, productId: 'grapes', units, source: 'yardSale', cost: { state: 'documented', unitCents: 100 }, acquiredOn: null, seq: units, lastOp: id, ...x,
  });
  it('adds up hand entries with nothing to tell them apart (the Christmas grapes)', () => {
    const lots = [lot('a', 10), lot('b', 1)];
    const lines = purchaseLines(lots);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.lot.units).toBe(11);
    expect(lines[0]!.ids.sort()).toEqual(['a', 'b']);
    expect(lots.map((l) => l.units)).toEqual([10, 1]);
  });
  it('keeps a different price, date or source apart, and every receipt purchase', () => {
    const r = { source: 'receipt' as const, receiptId: 'r1' };
    expect(
      purchaseLines([
        lot('a', 1),
        lot('b', 1, { cost: { state: 'documented', unitCents: 200 } }),
        lot('c', 1, { acquiredOn: '2026-12-01' }),
        lot('d', 1, { source: 'oldStock' }),
        lot('e', 1, r),
        lot('f', 1, r),
      ]),
    ).toHaveLength(6);
  });
});
