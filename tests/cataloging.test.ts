/**
 * Cataloging tasks against the Firestore emulator (brief §4–10), through the
 * same operations the screens use. Extraction is SIMULATED: lines are written
 * as the reader would save them. Live reading of real photos is tested separately.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, where, type Firestore } from 'firebase/firestore';
import { addLine, addLines, createReceipt, deleteLine, placeFromLine, type ReceiptDoc } from '../src/data/receiptOps';
import {
  combineTasks,
  matchTaskToStock,
  placeFromTask,
  resolveOverlap,
  saveStoreSetting,
  separateTask,
  splitTask,
  undoTask,
} from '../src/data/taskOps';
import { addStock, createProduct } from '../src/domain/stock';
import { buildTasks, portionProducts, storeSetting, type CatalogTask, type StoreSetting, type StoredTask } from '../src/domain/tasks';
import { summarize, type ReceiptLine } from '../src/domain/receipts';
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
async function allLines(rid: string): Promise<ReceiptLine[]> {
  const s = await getDocs(collection(db, 'receipts', rid, 'lines'));
  return s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReceiptLine, 'id'>) })).sort((a, b) => a.seq - b.seq);
}
async function stored(rid: string): Promise<StoredTask[]> {
  const s = await getDocs(collection(db, 'receipts', rid, 'tasks'));
  return s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StoredTask, 'id'>) }));
}
async function tasksOf(rid: string, store: StoreSetting): Promise<CatalogTask[]> {
  const r = await receipt(rid);
  const lots = await getDocs(query(collection(db, 'acquisitions'), where('receiptId', '==', rid)));
  const portionItems = portionProducts(lots.docs.map((d) => d.data() as { taskId?: string; productId: string; units: number }));
  return buildTasks(await allLines(rid), await stored(rid), { store, autoOff: r.autoOff, portionItems }).tasks;
}
async function owned(p: string): Promise<number> {
  return (await getDoc(doc(db, 'products', p))).get('ownedQty') as number;
}
async function qty(p: string, loc: string) {
  const s = await getDoc(doc(db, 'holdings', holdingId(p, loc, 'available')));
  return s.exists() ? s.get('qty') : 0;
}
/** Documented cents recorded per line, from the purchase lots. */
async function lotCents(rid: string): Promise<Map<string, { units: number; cents: number }>> {
  const s = await getDocs(query(collection(db, 'acquisitions'), where('receiptId', '==', rid)));
  const m = new Map<string, { units: number; cents: number }>();
  for (const d of s.docs) {
    const u = d.get('units') as number;
    if (!u) continue;
    const cur = m.get(d.get('lineId')) ?? { units: 0, cents: 0 };
    cur.units += u;
    cur.cents += u * (d.get('cost').unitCents as number);
    m.set(d.get('lineId'), cur);
  }
  return m;
}
const financial = (l: ReceiptLine) => [l.itemNumber, l.description, l.purchaseQty, l.regularPriceCents, l.actualPriceCents, l.lineDiscountCents, l.lineTotalCents, l.expectedUnits];

const read = (o: Partial<ReceiptLine>) => ({
  itemNumber: '',
  description: '',
  purchaseQty: 1,
  regularPriceCents: null,
  actualPriceCents: null,
  lineDiscountCents: null,
  lineTotalCents: null,
  ...o,
});

async function atHomeReceipt() {
  await saveStoreSetting(db, 'At Home', { name: 'At Home', itemNumbers: 'product', assorted: [] });
  const store = storeSetting('At Home', (await getDoc(doc(db, 'settings', 'stores'))).get('stores'));
  const rid = await createReceipt(db, { retailer: 'At Home', date: '2026-12-10', subtotalCents: 967 });
  await addLines(db, rid, [
    read({ itemNumber: '198973796874', description: 'Ash Pick Gltr Coi', purchaseQty: 2, actualPriceCents: 79, regularPriceCents: 199, lineTotalCents: 158 }),
    read({ itemNumber: '198973796898', description: 'Ash Pick Gltr Coi', purchaseQty: 1, actualPriceCents: 199, lineTotalCents: 199 }),
    read({ itemNumber: '198973796874', description: 'Ash Pick Gltr Coi', purchaseQty: 2, actualPriceCents: 78, regularPriceCents: 199, lineTotalCents: 156 }),
    read({ itemNumber: '198973796874', description: 'Ash Pick Gltr Coi', purchaseQty: 2, actualPriceCents: 77, regularPriceCents: 199, lineTotalCents: 154 }),
  ]);
  const totes = await Promise.all(['001', '002'].map(async (code) => {
    const id = `tote-${code}`;
    await setDoc(doc(db, 'locations', id), { kind: 'tote', code, label: '', status: 'active' });
    return id;
  }));
  return { rid, store, totes };
}

describe('acceptance 5, 11 and 12: one workflow for a consolidated product', () => {
  it('places all six pieces through one task, keeps every line’s own price, and refuses a second count', async () => {
    const { rid, store, totes } = await atHomeReceipt();
    const before = (await allLines(rid)).map(financial);
    const ash = (await tasksOf(rid, store)).find((t) => t.itemNumber === '198973796874')!;
    expect(ash).toMatchObject({ kind: 'auto', units: 6, paidCents: 468, regularCents: 1194 });

    const p = await createProduct(db, { name: 'Gold glitter ash pick' });
    const placed = await placeFromTask(db, amanda, await receipt(rid), ash, p, [
      { locationId: totes[0]!, qty: 4, status: 'available' },
      { locationId: totes[1]!, qty: 2, status: 'available' },
    ]);
    expect(placed).toBe(6);
    expect(await owned(p)).toBe(6);
    expect(await qty(p, totes[0]!)).toBe(4);
    expect(await qty(p, totes[1]!)).toBe(2);

    // Every line's lots carry that line's exact total: $1.58, $1.56, $1.54 = $4.68.
    const lines = await allLines(rid);
    const cents = await lotCents(rid);
    for (const l of lines.filter((x) => x.itemNumber === '198973796874')) {
      expect(cents.get(l.id)).toEqual({ units: 2, cents: l.lineTotalCents });
      expect(l.recordedUnits).toBe(2);
      expect(l.productId).toBe(p);
    }
    expect([...cents.values()].reduce((n, c) => n + c.cents, 0)).toBe(468);
    // The receipt's printed figures never changed.
    expect(lines.map(financial)).toEqual(before);

    // Done: nothing left, and placing again is refused rather than counted twice.
    const after = (await tasksOf(rid, store)).find((t) => t.itemNumber === '198973796874')!;
    expect(after).toMatchObject({ state: 'resolved', remaining: 0 });
    await expect(placeFromTask(db, amanda, await receipt(rid), after, p, [{ locationId: totes[0]!, qty: 1, status: 'available' }])).rejects.toThrow(/left/);
    // Even a stale task can't place more than the line has left.
    await expect(placeFromTask(db, amanda, await receipt(rid), ash, p, [{ locationId: totes[0]!, qty: 1, status: 'available' }])).rejects.toThrow(/left on this line/);
    expect(await owned(p)).toBe(6);
  });

  it('12: pieces counted from a tote before the receipt are linked, not added again', async () => {
    const { rid, store, totes } = await atHomeReceipt();
    const p = await createProduct(db, { name: 'Gold glitter ash pick' });
    await addStock(db, amanda, { productId: p, locationId: totes[0]!, qty: 3 }); // tote-first, unknown source
    const ash = (await tasksOf(rid, store)).find((t) => t.itemNumber === '198973796874')!;
    const res = await matchTaskToStock(db, amanda, await receipt(rid), ash, p, 6);
    expect(res).toEqual({ matched: 3, excess: 3 });
    expect(await owned(p)).toBe(3);
    const again = (await tasksOf(rid, store)).find((t) => t.itemNumber === '198973796874')!;
    expect(again.remaining).toBe(3);
    await placeFromTask(db, amanda, await receipt(rid), again, p, [{ locationId: totes[1]!, qty: 3, status: 'available' }]);
    expect(await owned(p)).toBe(6);
    expect([...(await lotCents(rid)).values()].reduce((n, c) => n + c.cents, 0)).toBe(468);
  });

  it('6: the look-alike SKU stays its own task and can be cataloged separately', async () => {
    const { rid, store, totes } = await atHomeReceipt();
    const other = (await tasksOf(rid, store)).find((t) => t.itemNumber === '198973796898')!;
    expect(other).toMatchObject({ kind: 'line', units: 1 });
    const p = await createProduct(db, { name: 'Silver ash pick' });
    await placeFromTask(db, amanda, await receipt(rid), other, p, [{ locationId: totes[0]!, qty: 1, status: 'available' }]);
    const ash = (await tasksOf(rid, store)).find((t) => t.itemNumber === '198973796874')!;
    expect(ash.remaining).toBe(6);
  });
});

describe('acceptance 7, 8 and 10: Hobby Lobby department codes, combined by hand', () => {
  async function hobbyLobby() {
    const rid = await createReceipt(db, { retailer: 'HOBBY LOBBY #312', date: '2026-12-01' });
    await addLines(db, rid, [
      read({ itemNumber: '104000000', description: 'Christmas', actualPriceCents: 599, lineTotalCents: 599 }),
      read({ itemNumber: '104000000', description: 'Christmas', actualPriceCents: 1999, lineTotalCents: 1999 }),
      read({ itemNumber: '104000000', description: 'Christmas', actualPriceCents: 599, lineTotalCents: 599 }),
      read({ itemNumber: '104000000', description: 'Christmas', actualPriceCents: 649, regularPriceCents: 1299, lineTotalCents: 649 }),
    ]);
    return rid;
  }
  const hl = storeSetting('Hobby Lobby', {});

  it('7: unrelated purchases under 104000000 stay separate by default', async () => {
    const rid = await hobbyLobby();
    expect((await tasksOf(rid, hl)).map((t) => t.kind)).toEqual(['line', 'line', 'line', 'line']);
  });

  it('8 and 10: three berry stems combined by hand, placed once, then a combine separated without touching the receipt', async () => {
    const rid = await hobbyLobby();
    const before = (await allLines(rid)).map(financial);
    const t0 = await tasksOf(rid, hl);
    await combineTasks(db, rid, [t0[0]!, t0[2]!, t0[3]!]); // nonconsecutive, different prices
    const t1 = await tasksOf(rid, hl);
    expect(t1.map((t) => [t.kind, t.units, t.paidCents])).toEqual([
      ['combine', 3, 1847],
      ['line', 1, 1999],
    ]);

    // Undo the combine before cataloging: back to four lines, nothing changed.
    await separateTask(db, await receipt(rid), t1[0]!);
    expect((await tasksOf(rid, hl)).map((t) => t.kind)).toEqual(['line', 'line', 'line', 'line']);
    expect((await allLines(rid)).map(financial)).toEqual(before);

    // Combine again and catalog all three as one item.
    const t2 = await tasksOf(rid, hl);
    await combineTasks(db, rid, [t2[0]!, t2[2]!, t2[3]!]);
    const stems = (await tasksOf(rid, hl))[0]!;
    await setDoc(doc(db, 'locations', 'tote-005'), { kind: 'tote', code: '005', label: '', status: 'active' });
    const p = await createProduct(db, { name: 'Red berry stem' });
    await placeFromTask(db, amanda, await receipt(rid), stems, p, [{ locationId: 'tote-005', qty: 3, status: 'available' }]);
    expect(await owned(p)).toBe(3);
    const cents = await lotCents(rid);
    expect([...cents.values()].map((c) => c.cents).sort()).toEqual([599, 599, 649]);
    expect((await allLines(rid)).map(financial)).toEqual(before);

    // Separating after placing is safe too: each line shows what it holds.
    await separateTask(db, await receipt(rid), (await tasksOf(rid, hl))[0]!);
    const back = await tasksOf(rid, hl);
    expect(back.map((t) => [t.state, t.remaining])).toEqual([
      ['resolved', 0],
      ['pending', 1],
      ['resolved', 0],
      ['resolved', 0],
    ]);
    expect(await owned(p)).toBe(3);
  });
});

describe('acceptance 9 and 11: splitting one line into different products', () => {
  it('six assorted ornaments become 3 red, 2 gold and 1 white, with costs adding up to the cent', async () => {
    const rid = await createReceipt(db, { retailer: 'At Home', date: '2026-12-10' });
    await addLines(db, rid, [read({ itemNumber: '198973796900', description: 'Ornament Asst', purchaseQty: 6, actualPriceCents: 167, lineTotalCents: 1000 })]);
    const store: StoreSetting = { name: 'At Home', itemNumbers: 'product', assorted: [] };
    const [whole] = await tasksOf(rid, store);
    await splitTask(db, rid, whole!, [
      { units: 3, label: 'Red' },
      { units: 2, label: 'Gold' },
      { units: 1, label: 'White' },
    ]);
    const parts = await tasksOf(rid, store);
    expect(parts.map((t) => [t.kind, t.label, t.remaining])).toEqual([
      ['split', 'Red', 3],
      ['split', 'Gold', 2],
      ['split', 'White', 1],
    ]);
    await setDoc(doc(db, 'locations', 'tote-009'), { kind: 'tote', code: '009', label: '', status: 'active' });
    const ids: string[] = [];
    for (const t of parts) {
      const p = await createProduct(db, { name: `${t.label} ornament` });
      ids.push(p);
      await placeFromTask(db, amanda, await receipt(rid), t, p, [{ locationId: 'tote-009', qty: t.remaining, status: 'available' }]);
    }
    expect(await Promise.all(ids.map(owned))).toEqual([3, 2, 1]);
    const [line] = await allLines(rid);
    expect(line).toMatchObject({ recordedUnits: 6, lineTotalCents: 1000, purchaseQty: 6, expectedUnits: 6 });
    expect([...(await lotCents(rid)).values()]).toEqual([{ units: 6, cents: 1000 }]);
    // Each product's purchase lots point back to the source line.
    for (const p of ids) {
      const lots = await getDocs(query(collection(db, 'acquisitions'), where('productId', '==', p)));
      expect(lots.docs.every((d) => d.get('lineId') === line!.id && d.get('receiptId') === rid)).toBe(true);
    }
    const done = await tasksOf(rid, store);
    expect(done.every((t) => t.state === 'resolved')).toBe(true);
    expect(summarize(await receipt(rid), await allLines(rid)).openLines).toBe(0);

    // Undo one portion: only its pieces come back out; the others stay.
    const gold = done.find((t) => t.label === 'Gold')!;
    expect(await undoTask(db, amanda, rid, gold)).toBe(2);
    expect(await Promise.all(ids.map(owned))).toEqual([3, 0, 1]);
    const after = await tasksOf(rid, store);
    expect(after.map((t) => [t.label, t.recorded, t.remaining])).toEqual([
      ['Red', 3, 0],
      ['Gold', 0, 2],
      ['White', 1, 0],
    ]);
    expect((await allLines(rid))[0]!.recordedUnits).toBe(4);
    // Placed again, the line still adds up to exactly $10.00.
    await placeFromTask(db, amanda, await receipt(rid), after[1]!, ids[1]!, [{ locationId: 'tote-009', qty: 2, status: 'available' }]);
    expect([...(await lotCents(rid)).values()]).toEqual([{ units: 6, cents: 1000 }]);
  });

  it('a Hobby Lobby line of four different decorations splits into four items; the split can be undone', async () => {
    const rid = await createReceipt(db, { retailer: 'Hobby Lobby', date: '2026-12-01' });
    await addLines(db, rid, [read({ itemNumber: '104000000', description: 'Christmas', purchaseQty: 4, actualPriceCents: 599, lineTotalCents: 2396 })]);
    const hl = storeSetting('Hobby Lobby', {});
    const [whole] = await tasksOf(rid, hl);
    await expect(splitTask(db, rid, whole!, [{ units: 3 }, { units: 2 }])).rejects.toThrow(/come to 5/);
    await splitTask(db, rid, whole!, [{ units: 1 }, { units: 1 }, { units: 1 }, { units: 1 }]);
    const parts = await tasksOf(rid, hl);
    expect(parts).toHaveLength(4);
    await separateTask(db, await receipt(rid), parts[0]!, await stored(rid));
    expect(await tasksOf(rid, hl)).toMatchObject([{ kind: 'line', units: 4 }]);
  });
});

describe('each part of a split is its own item (Michael, Dec 28)', () => {
  it('14 at $1.60 split 7 / 5 / 2: each part shows only its own item, count and cost; the line stays as printed', async () => {
    const rid = await createReceipt(db, { retailer: 'Hobby Lobby', date: '2026-12-20' });
    await addLines(db, rid, [
      read({ itemNumber: '104000000', description: 'Christmas', purchaseQty: 14, actualPriceCents: 160, regularPriceCents: 799, lineTotalCents: 2240 }),
    ]);
    const hl = storeSetting('Hobby Lobby', {});
    await splitTask(db, rid, (await tasksOf(rid, hl))[0]!, [{ units: 7, label: 'Rose gold' }, { units: 5, label: 'Teal' }, { units: 2 }]);
    await setDoc(doc(db, 'locations', 'tote-009'), { kind: 'tote', code: '009', label: '', status: 'active' });
    // Nothing placed yet: no part borrows an item.
    expect((await tasksOf(rid, hl)).map((t) => t.productIds)).toEqual([[], [], []]);

    const rose = await createProduct(db, { name: 'Pale rose gold posable poinsettia' });
    const teal = await createProduct(db, { name: 'Pale teal posable poinsettia' });
    const fern = await createProduct(db, { name: 'White snow fern' });
    const place = async (i: number, p: string) => {
      const t = (await tasksOf(rid, hl))[i]!;
      await placeFromTask(db, amanda, await receipt(rid), t, p, [{ locationId: 'tote-009', qty: t.remaining, status: 'available' }]);
    };
    await place(0, rose);
    // One part cataloged: the others still wait for their own item.
    expect((await tasksOf(rid, hl)).map((t) => t.productIds)).toEqual([[rose], [], []]);
    await place(1, teal);
    // The fern was already counted in a tote, then linked to this receipt.
    await addStock(db, amanda, { productId: fern, locationId: 'tote-009', qty: 2, status: 'available', acquisition: { source: 'unknown', cost: { state: 'unknown' } } });
    await matchTaskToStock(db, amanda, await receipt(rid), (await tasksOf(rid, hl))[2]!, fern, 2);

    const done = await tasksOf(rid, hl);
    expect(done.map((t) => [t.productIds, t.units, t.recorded, t.paidCents, t.regularCents])).toEqual([
      [[rose], 7, 7, 1120, 5593],
      [[teal], 5, 5, 800, 3995],
      [[fern], 2, 2, 320, 1598],
    ]);
    const lines = await allLines(rid);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ description: 'Christmas', purchaseQty: 14, actualPriceCents: 160, lineTotalCents: 2240, recordedUnits: 14 });

    // Taking one part back empties that part only.
    await undoTask(db, amanda, rid, done[1]!);
    expect((await tasksOf(rid, hl)).map((t) => t.productIds)).toEqual([[rose], [], [fern]]);
  });
});

describe('overlap decisions (brief §2)', () => {
  it('Count once sets the later reading aside, Keep both restores it; placement waits until decided', async () => {
    const rid = await createReceipt(db, { retailer: 'At Home', date: '2026-12-10', subtotalCents: 1499 });
    await addLines(db, rid, [
      { ...read({ description: 'Snow Globe', actualPriceCents: 1499, lineTotalCents: 1499 }), id: 'a', overlap: { otherLineId: 'b', state: 'review', seam: [2, 3], why: 'one identical line' }, source: { section: 2, pos: 4, fileId: 'f2' } },
      { ...read({ description: 'Snow Globe', actualPriceCents: 1499, lineTotalCents: 1499 }), id: 'b', overlap: { otherLineId: 'a', state: 'review', seam: [2, 3], why: 'one identical line' }, source: { section: 3, pos: 1, fileId: 'f3' } },
    ]);
    const store = storeSetting('At Home', {});
    const ts = await tasksOf(rid, store);
    expect(ts.every((t) => t.review)).toBe(true);
    const p = await createProduct(db, { name: 'Snow globe' });
    await setDoc(doc(db, 'locations', 'tote-1'), { kind: 'tote', code: '001', label: '', status: 'active' });
    await expect(placeFromTask(db, amanda, await receipt(rid), ts[0]!, p, [{ locationId: 'tote-1', qty: 1, status: 'available' }])).rejects.toThrow(/Decide/);

    let [a, b] = await allLines(rid);
    await resolveOverlap(db, rid, a!, b!, 'countOnce');
    [a, b] = await allLines(rid);
    expect([a!.excluded, b!.excluded]).toEqual([false, true]);
    expect(summarize(await receipt(rid), await allLines(rid)).lines).toBe(1);
    expect(await tasksOf(rid, store)).toHaveLength(1);
    // Both readings are still there, with their photos.
    expect(b).toMatchObject({ description: 'Snow Globe', lineTotalCents: 1499, source: { fileId: 'f3' } });

    await resolveOverlap(db, rid, b!, a!, 'keepBoth');
    [a, b] = await allLines(rid);
    expect([a!.excluded, b!.excluded, a!.overlap?.state, b!.overlap?.state]).toEqual([false, false, 'keepBoth', 'keepBoth']);
    expect(await tasksOf(rid, store)).toHaveLength(2);
  });

  it('deleting one reading of a pair brings the other back, so the purchase is never lost', async () => {
    const rid = await createReceipt(db, { retailer: 'At Home', date: '2026-12-10' });
    await addLines(db, rid, [
      { ...read({ description: 'B', actualPriceCents: 200, lineTotalCents: 200 }), id: 'a', overlap: { otherLineId: 'b', state: 'auto', seam: [1, 2], why: '' } },
      { ...read({ description: 'B', actualPriceCents: 200, lineTotalCents: 200 }), id: 'b', excluded: true, overlap: { otherLineId: 'a', state: 'auto', seam: [1, 2], why: '' } },
    ]);
    const [a] = await allLines(rid);
    await deleteLine(db, rid, a!);
    const left = await allLines(rid);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ id: 'b', excluded: false, overlap: null });
  });
});

describe('acceptance 13: receipts and lines from before this change', () => {
  it('a line with none of the new fields places, totals and undoes as before (now to the cent)', async () => {
    const rid = await createReceipt(db, { retailer: 'Michaels', date: '2026-11-20', totalCents: 2398 });
    const lid = await addLine(db, rid, 1, {
      itemNumber: '',
      description: 'Glass ornaments 50pk',
      purchaseQty: 2,
      actualPriceCents: 1199,
      regularPriceCents: null,
      lineDiscountCents: null,
      lineTotalCents: null,
      class: 'inventory',
      expectedUnits: 100,
    });
    const line = { id: lid, ...((await getDoc(doc(db, 'receipts', rid, 'lines', lid))).data() as Omit<ReceiptLine, 'id'>) };
    expect(line.excluded).toBeUndefined();
    await setDoc(doc(db, 'locations', 'tote-1'), { kind: 'tote', code: '001', label: '', status: 'active' });
    const p = await createProduct(db, { name: 'Gold glass ornament' });
    await placeFromLine(db, amanda, await receipt(rid), line, p, [{ locationId: 'tote-1', qty: 60, status: 'available' }]);
    const fresh = { id: lid, ...((await getDoc(doc(db, 'receipts', rid, 'lines', lid))).data() as Omit<ReceiptLine, 'id'>) };
    await placeFromLine(db, amanda, await receipt(rid), fresh, p, [{ locationId: 'tote-1', qty: 40, status: 'available' }]);
    expect(await owned(p)).toBe(100);
    expect([...(await lotCents(rid)).values()]).toEqual([{ units: 100, cents: 2398 }]);
    const ts = buildTasks(await allLines(rid), await stored(rid), { store: storeSetting('Michaels', {}) }).tasks;
    expect(ts).toMatchObject([{ kind: 'line', state: 'resolved' }]);
  });
});
