/**
 * Receipts (R01–R03). A receipt and its lines live in receipts/{id} and
 * receipts/{id}/lines/{lineId}. Recording pieces from a line writes the stock
 * ledger entry AND the line's progress in one atomic batch, so the checklist
 * can never disagree with inventory, even if the app closes mid-save.
 */
import {
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { deleteObject, ref as storageRef, type FirebaseStorage } from 'firebase/storage';
import { addStock, matchReceipt, planUndoLot, undoReceiptLot, UndoBlocked, type Actor } from '../domain/stock';
import { holdingId } from '../domain/types';
import { summarize, unitCost, type LineClass, type ReceiptHeader, type ReceiptLine } from '../domain/receipts';
import type { Status } from '../domain/types';

export interface ReceiptDoc extends ReceiptHeader {
  id: string;
  notes: string;
  files?: import('../media/queue').StoredPhoto[];
  lineCount?: number;
  openLines?: number;
  status?: 'open' | 'complete';
  createdAt?: unknown;
}

export async function createReceipt(db: Firestore, h: Partial<ReceiptHeader> & { retailer: string }): Promise<string> {
  const ref = await addDoc(collection(db, 'receipts'), {
    retailer: h.retailer.trim(),
    storeLocation: h.storeLocation?.trim() ?? '',
    date: h.date ?? null,
    subtotalCents: h.subtotalCents ?? null,
    discountCents: h.discountCents ?? null,
    taxCents: h.taxCents ?? null,
    totalCents: h.totalCents ?? null,
    notes: '',
    files: [],
    lineCount: 0,
    openLines: 0,
    status: 'open',
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function updateReceipt(db: Firestore, id: string, patch: Partial<Omit<ReceiptDoc, 'id'>>): Promise<void> {
  await updateDoc(doc(db, 'receipts', id), { ...patch, updatedAt: serverTimestamp() });
}

/** Keep the list's "open lines" badge in step with the checklist. */
export async function syncReceiptSummary(db: Firestore, r: ReceiptDoc, lines: ReceiptLine[]): Promise<void> {
  const s = summarize(r, lines);
  const status = lines.length > 0 && s.openLines === 0 ? 'complete' : 'open';
  if (r.lineCount === s.lines && r.openLines === s.openLines && r.status === status) return;
  await updateDoc(doc(db, 'receipts', r.id), { lineCount: s.lines, openLines: s.openLines, status });
}

export type LineInput = Omit<ReceiptLine, 'id' | 'recordedUnits' | 'productId' | 'seq'>;

export async function addLine(db: Firestore, receiptId: string, seq: number, l: LineInput): Promise<string> {
  const ref = await addDoc(collection(db, 'receipts', receiptId, 'lines'), {
    ...l,
    seq,
    recordedUnits: 0,
    productId: null,
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function updateLine(db: Firestore, receiptId: string, lineId: string, patch: Partial<Omit<ReceiptLine, 'id'>>): Promise<void> {
  await updateDoc(doc(db, 'receipts', receiptId, 'lines', lineId), { ...patch, updatedAt: serverTimestamp() });
}

/** Lines with pieces already recorded can't be deleted (their stock and history depend on them). */
export async function deleteLine(db: Firestore, receiptId: string, line: ReceiptLine): Promise<void> {
  if (line.recordedUnits > 0) throw new Error('Pieces from this line are already recorded.');
  await deleteDoc(doc(db, 'receipts', receiptId, 'lines', line.id));
}

/** R01b: Supplies or Personal resolve the line; back to Inventory reopens it. */
export async function classifyLine(db: Firestore, receiptId: string, line: ReceiptLine, cls: LineClass): Promise<void> {
  if (cls !== 'inventory' && line.recordedUnits > 0) throw new Error('Pieces from this line are already in inventory.');
  await updateLine(db, receiptId, line.id, { class: cls });
}

export interface Placement {
  locationId: string;
  qty: number;
  status: Status;
}

/**
 * Places pieces from an Inventory line into totes or staging (R02, R08, R09).
 * Each placement is one atomic write: stock + purchase lot + line progress.
 * Saved placements stay saved if a later one fails; the checklist shows
 * exactly what remains.
 */
export async function placeFromLine(
  db: Firestore,
  actor: Actor,
  receipt: ReceiptDoc,
  line: ReceiptLine,
  productId: string,
  placements: Placement[],
): Promise<number> {
  const lineRef = doc(db, 'receipts', receipt.id, 'lines', line.id);
  const cents = unitCost(line);
  let placed = 0;
  for (const p of placements.filter((x) => x.qty > 0)) {
    await addStock(db, actor, {
      productId,
      locationId: p.locationId,
      qty: p.qty,
      status: p.status,
      acquisition: {
        source: 'receipt',
        cost: cents === null ? { state: 'unknown' } : { state: 'documented', unitCents: cents },
        acquiredOn: receipt.date,
        retailer: receipt.retailer,
        receiptId: receipt.id,
        lineId: line.id,
      },
      extra: (batch) => batch.update(lineRef, { recordedUnits: increment(p.qty), productId, productIds: arrayUnion(productId), updatedAt: serverTimestamp() }),
    });
    placed += p.qty;
  }
  return placed;
}

/**
 * R03: these pieces were already cataloged from a tote. Claims up to `units`
 * of that item's not-yet-sourced stock for this receipt line without adding
 * stock. Returns how many matched and how many are left to place.
 */
export async function matchLineToStock(
  db: Firestore,
  actor: Actor,
  receipt: ReceiptDoc,
  line: ReceiptLine,
  productId: string,
  units: number,
): Promise<{ matched: number; excess: number }> {
  const lineRef = doc(db, 'receipts', receipt.id, 'lines', line.id);
  const cents = unitCost(line);
  const res = await matchReceipt(db, actor, {
    productId,
    units,
    receiptId: receipt.id,
    lineId: line.id,
    retailer: receipt.retailer,
    acquiredOn: receipt.date,
    cost: cents === null ? { state: 'unknown' } : { state: 'documented', unitCents: cents },
    extra: (batch, _op, matched) =>
      batch.update(lineRef, { recordedUnits: increment(matched), productId, productIds: arrayUnion(productId), updatedAt: serverTimestamp() }),
  });
  return { matched: res.matched, excess: res.excess };
}

/**
 * Takes back every piece a line placed or matched, so the line can be edited,
 * re-placed or deleted. Checks everything first and writes nothing unless all
 * of it can be undone; each purchase lot is then one atomic ledgered step.
 */
export async function undoLine(db: Firestore, actor: Actor, receiptId: string, line: ReceiptLine): Promise<number> {
  const lotsSnap = await getDocs(
    query(collection(db, 'acquisitions'), where('receiptId', '==', receiptId), where('lineId', '==', line.id)),
  );
  const lotIds = lotsSnap.docs.filter((d) => (d.get('units') as number) > 0).map((d) => d.id);
  const plans = await Promise.all(lotIds.map((id) => planUndoLot(db, id)));

  // Placements into the same spot must all still be there together.
  const needed = new Map<
    string,
    { locationId: string; status: NonNullable<(typeof plans)[number]['status']>; units: number; productId: string }
  >();
  for (const p of plans) {
    if (p.kind !== 'intake') continue;
    const productId = lotsSnap.docs.find((d) => d.id === p.lotId)!.get('productId') as string;
    const key = holdingId(productId, p.locationId!, p.status!);
    const cur = needed.get(key) ?? { locationId: p.locationId!, status: p.status!, units: 0, productId };
    cur.units += p.units;
    needed.set(key, cur);
  }
  for (const [key, n] of needed) {
    const snap = await getDoc(doc(db, 'holdings', key));
    const have = snap.exists() ? (snap.get('qty') as number) : 0;
    if (have < n.units) {
      throw new UndoBlocked(`Only ${have} of the ${n.units} pieces placed there are still there.`, n.locationId, n.status, have, n.units);
    }
  }

  let remaining = line.recordedUnits;
  let undone = 0;
  for (const p of plans) {
    const lineRef = doc(db, 'receipts', receiptId, 'lines', line.id);
    await undoReceiptLot(db, actor, {
      lotId: p.lotId,
      extra: (batch, _op, units) => {
        remaining -= units;
        batch.update(lineRef, {
          recordedUnits: increment(-units),
          ...(remaining <= 0 ? { productId: null, productIds: [] } : {}),
          updatedAt: serverTimestamp(),
        });
      },
    });
    undone += p.units;
  }
  return undone;
}

/** A receipt can be deleted only while nothing from it is in inventory. */
export function deleteBlockers(lines: ReceiptLine[]): ReceiptLine[] {
  return lines.filter((l) => l.recordedUnits > 0);
}

/** Deletes the receipt, its lines and its photos. Purchase history it fed is undone first (see deleteBlockers). */
export async function deleteReceipt(db: Firestore, storage: FirebaseStorage | null, r: ReceiptDoc, lines: ReceiptLine[]): Promise<void> {
  const blockers = deleteBlockers(lines);
  if (blockers.length)
    throw new Error(`Undo the pieces placed from ${blockers.length === 1 ? 'one line' : `${blockers.length} lines`} first.`);
  const fresh = await getDocs(collection(db, 'receipts', r.id, 'lines'));
  if (fresh.docs.some((d) => ((d.get('recordedUnits') as number) ?? 0) > 0))
    throw new Error('Pieces from this receipt were just placed. Undo them first.');
  const batch = writeBatch(db);
  for (const d of fresh.docs) batch.delete(d.ref);
  batch.delete(doc(db, 'receipts', r.id));
  await batch.commit();
  // Photos last: a failure here leaves only orphaned files, never a receipt without its photo.
  if (storage) {
    const paths = (r.files ?? []).flatMap((f) => [f.original, f.preview, f.thumb]).filter((x): x is string => Boolean(x));
    await Promise.allSettled(paths.map((p) => deleteObject(storageRef(storage, p))));
  }
}

/** Lines read from the receipt photo (R01c), added in one write so a receipt never ends up half-filled. */
export async function addLines(
  db: Firestore,
  receiptId: string,
  lines: Omit<LineInput, 'class' | 'expectedUnits'>[],
  startSeq = 1,
): Promise<void> {
  if (!lines.length) return;
  const batch = writeBatch(db);
  lines.forEach((l, i) => {
    batch.set(doc(collection(db, 'receipts', receiptId, 'lines')), {
      ...l,
      class: 'inventory',
      // One usable piece per unit bought until Amanda says it's a pack (R06).
      expectedUnits: l.purchaseQty,
      seq: startSeq + i,
      recordedUnits: 0,
      productId: null,
      fromReading: true,
      createdAt: serverTimestamp(),
    });
  });
  await batch.commit();
}

/**
 * Removes one photo or PDF page from a receipt. The record changes first, so
 * the receipt never points at a missing file; the stored files go after.
 */
export async function deleteReceiptFile(db: Firestore, storage: FirebaseStorage | null, r: ReceiptDoc, fileId: string): Promise<void> {
  const f = (r.files ?? []).find((x) => x.id === fileId);
  if (!f) return;
  await updateReceipt(db, r.id, { files: (r.files ?? []).filter((x) => x.id !== fileId) });
  if (storage) {
    const paths = [f.original, f.preview, f.thumb].filter((x): x is string => Boolean(x));
    await Promise.allSettled(paths.map((p) => deleteObject(storageRef(storage, p))));
  }
}
