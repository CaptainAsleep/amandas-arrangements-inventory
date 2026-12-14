/**
 * Receipts (R01–R03). A receipt and its lines live in receipts/{id} and
 * receipts/{id}/lines/{lineId}. Recording pieces from a line writes the stock
 * ledger entry AND the line's progress in one atomic batch, so the checklist
 * can never disagree with inventory, even if the app closes mid-save.
 */
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  increment,
  serverTimestamp,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import { addStock, matchReceipt, type Actor } from '../domain/stock';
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
      extra: (batch) => batch.update(lineRef, { recordedUnits: increment(p.qty), productId, updatedAt: serverTimestamp() }),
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
    extra: (batch, _op, matched) => batch.update(lineRef, { recordedUnits: increment(matched), productId, updatedAt: serverTimestamp() }),
  });
  return { matched: res.matched, excess: res.excess };
}

