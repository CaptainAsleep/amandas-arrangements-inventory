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
import { addStock, matchReceipt, planUndoLot, StockError, undoReceiptLot, UndoBlocked, type Actor } from '../domain/stock';
import { holdingId } from '../domain/types';
import { lineTotal, summarize, type LineClass, type ReceiptHeader, type ReceiptLine } from '../domain/receipts';
import { exactShare, priceTiers } from '../domain/tasks';
import type { ReadingMeta } from '../domain/reconcile';
import type { Status } from '../domain/types';

export interface ReceiptDoc extends ReceiptHeader {
  id: string;
  notes: string;
  files?: import('../media/queue').StoredPhoto[];
  lineCount?: number;
  openLines?: number;
  /** Cataloging tasks still to do (brief §9); older receipts only have openLines. */
  openTasks?: number;
  status?: 'open' | 'complete';
  /** What reading the photos left behind: unread sections, where photos met (brief §3). */
  reading?: ReadingMeta | null;
  /** Item numbers separated back into lines on this receipt (brief §5). */
  autoOff?: string[];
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
export async function syncReceiptSummary(db: Firestore, r: ReceiptDoc, lines: ReceiptLine[], openTasks?: number): Promise<void> {
  const s = summarize(r, lines);
  const open = openTasks ?? s.openLines;
  const status = s.lines > 0 && open === 0 ? 'complete' : 'open';
  if (r.lineCount === s.lines && r.openLines === s.openLines && r.status === status && (openTasks === undefined || r.openTasks === openTasks)) return;
  await updateDoc(doc(db, 'receipts', r.id), {
    lineCount: s.lines,
    openLines: s.openLines,
    status,
    ...(openTasks === undefined ? {} : { openTasks }),
  });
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

/**
 * Lines with pieces already recorded can't be deleted (their stock and history
 * depend on them). If the line was one of an overlap pair, the other reading
 * stops pointing at it, and is counted again if it had been set aside, so
 * deleting one reading never loses the purchase.
 */
export async function deleteLine(db: Firestore, receiptId: string, line: ReceiptLine): Promise<void> {
  if (line.recordedUnits > 0) throw new Error('Pieces from this line are already recorded.');
  const tasks = await getDocs(collection(db, 'receipts', receiptId, 'tasks'));
  const batch = writeBatch(db);
  for (const t of tasks.docs) {
    const ids = (t.get('lineIds') as string[]) ?? [];
    if (!ids.includes(line.id)) continue;
    if (t.get('kind') === 'split') throw new Error('This line is split into different items. Separate the split first.');
    const rest = ids.filter((x) => x !== line.id);
    if (rest.length > 1) batch.update(t.ref, { lineIds: rest });
    else batch.delete(t.ref);
  }
  if (line.overlap?.otherLineId) {
    const other = await getDoc(doc(db, 'receipts', receiptId, 'lines', line.overlap.otherLineId));
    if (other.exists()) batch.update(other.ref, { overlap: null, excluded: false, updatedAt: serverTimestamp() });
  }
  batch.delete(doc(db, 'receipts', receiptId, 'lines', line.id));
  await batch.commit();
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

/** What the line's purchase lots already hold: pieces, and documented cents. */
async function lineLots(db: Firestore, receiptId: string, lineId: string): Promise<{ units: number; cents: number }> {
  const snap = await getDocs(query(collection(db, 'acquisitions'), where('receiptId', '==', receiptId), where('lineId', '==', lineId)));
  let units = 0;
  let cents = 0;
  for (const d of snap.docs) {
    const u = (d.get('units') as number) ?? 0;
    if (u <= 0) continue;
    units += u;
    const c = d.get('cost') as { state: string; unitCents?: number } | undefined;
    if (c?.state === 'documented' && typeof c.unitCents === 'number') cents += u * c.unitCents;
  }
  return { units, cents };
}

type Recording = { kind: 'place'; locationId: string; status: Status } | { kind: 'match' };

/**
 * Records `k` pieces from one receipt line: placed into a spot, or matched to
 * stock already counted. Each piece carries the line's own price, worked out
 * so the line's lots add up to its printed total to the cent once all its
 * pieces are in (the last pieces absorb the rounding). When that needs two
 * unit prices (e.g. $10 / 3) it is two ledgered steps. Each step updates the
 * line's progress (and a split portion's) in the same atomic write.
 * Returns how many pieces were recorded (a match can find fewer).
 */
async function recordFromLine(
  db: Firestore,
  actor: Actor,
  receipt: ReceiptDoc,
  lineId: string,
  productId: string,
  k: number,
  how: Recording,
  portionId: string | null,
): Promise<number> {
  const lineRef = doc(db, 'receipts', receipt.id, 'lines', lineId);
  const snap = await getDoc(lineRef);
  if (!snap.exists()) throw new StockError('That receipt line no longer exists.');
  const line = { id: lineId, ...(snap.data() as Omit<ReceiptLine, 'id'>) };
  if (line.excluded) throw new StockError('This reading is set aside as a repeat from overlapping photos.');
  const left = line.expectedUnits - line.recordedUnits;
  if (k > left) throw new StockError(`Only ${left} left on this line.`);
  const total = lineTotal(line);
  const prior = await lineLots(db, receipt.id, lineId);
  const tiers: { units: number; unitCents: number | null }[] =
    total === null ? [{ units: k, unitCents: null }] : priceTiers(exactShare(total, line.expectedUnits, line.recordedUnits, prior.cents, k), k);
  const progress = (batch: import('firebase/firestore').WriteBatch, n: number) => {
    batch.update(lineRef, { recordedUnits: increment(n), productId, productIds: arrayUnion(productId), updatedAt: serverTimestamp() });
    if (portionId) batch.update(doc(db, 'receipts', receipt.id, 'tasks', portionId), { recorded: increment(n), updatedAt: serverTimestamp() });
  };
  let recorded = 0;
  for (const t of tiers) {
    const cost = t.unitCents === null ? { state: 'unknown' as const } : { state: 'documented' as const, unitCents: t.unitCents };
    if (how.kind === 'place') {
      await addStock(db, actor, {
        productId,
        locationId: how.locationId,
        qty: t.units,
        status: how.status,
        acquisition: {
          source: 'receipt',
          cost,
          acquiredOn: receipt.date,
          retailer: receipt.retailer,
          receiptId: receipt.id,
          lineId,
          taskId: portionId,
        },
        extra: (batch) => progress(batch, t.units),
      });
      recorded += t.units;
    } else {
      const res = await matchReceipt(db, actor, {
        productId,
        units: t.units,
        receiptId: receipt.id,
        lineId,
        taskId: portionId,
        retailer: receipt.retailer,
        acquiredOn: receipt.date,
        cost,
        extra: (batch, _op, matched) => progress(batch, matched),
      });
      recorded += res.matched;
      if (res.excess > 0) break;
    }
  }
  return recorded;
}

/**
 * Places pieces from an Inventory line into totes or staging (R02, R08, R09).
 * Each placement is ledgered with the line's progress in the same write.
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
  let placed = 0;
  for (const p of placements.filter((x) => x.qty > 0)) {
    placed += await recordFromLine(db, actor, receipt, line.id, productId, p.qty, { kind: 'place', locationId: p.locationId, status: p.status }, null);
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
  const matched = await recordFromLine(db, actor, receipt, line.id, productId, units, { kind: 'match' }, null);
  return { matched, excess: units - matched };
}

/** A piece of a task's work on one line (see domain/tasks drawFromTask). */
export interface LineDraw {
  lineId: string;
  units: number;
}

/** Places drawn pieces, line by line, for one destination. `portionId`: the split portion they count toward. */
export async function placeDraws(
  db: Firestore,
  actor: Actor,
  receipt: ReceiptDoc,
  draws: LineDraw[],
  productId: string,
  where: { locationId: string; status: Status },
  portionId: string | null,
): Promise<number> {
  let placed = 0;
  for (const d of draws) placed += await recordFromLine(db, actor, receipt, d.lineId, productId, d.units, { kind: 'place', ...where }, portionId);
  return placed;
}

/** Matches drawn pieces to stock already counted, stopping at the first line that runs out. */
export async function matchDraws(
  db: Firestore,
  actor: Actor,
  receipt: ReceiptDoc,
  draws: LineDraw[],
  productId: string,
  portionId: string | null,
): Promise<number> {
  let matched = 0;
  for (const d of draws) {
    const n = await recordFromLine(db, actor, receipt, d.lineId, productId, d.units, { kind: 'match' }, portionId);
    matched += n;
    if (n < d.units) break;
  }
  return matched;
}

/**
 * Takes back what some purchase lots of a receipt recorded. Checks everything
 * first and writes nothing unless all of it can be undone; each lot is then
 * one atomic ledgered step that also steps back its line's progress, and the
 * split portion's when the portion still exists.
 */
async function undoLots(db: Firestore, actor: Actor, receiptId: string, lots: import('firebase/firestore').QueryDocumentSnapshot[]): Promise<number> {
  const live = lots.filter((d) => (d.get('units') as number) > 0);
  const plans = await Promise.all(live.map((d) => planUndoLot(db, d.id)));

  // Placements into the same spot must all still be there together.
  const needed = new Map<
    string,
    { locationId: string; status: NonNullable<(typeof plans)[number]['status']>; units: number; productId: string }
  >();
  for (const p of plans) {
    if (p.kind !== 'intake') continue;
    const productId = live.find((d) => d.id === p.lotId)!.get('productId') as string;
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

  const tasks = await getDocs(collection(db, 'receipts', receiptId, 'tasks'));
  const portions = new Set(tasks.docs.map((d) => d.id));
  const left = new Map<string, number>();
  for (const id of new Set(live.map((d) => d.get('lineId') as string))) {
    const l = await getDoc(doc(db, 'receipts', receiptId, 'lines', id));
    left.set(id, l.exists() ? ((l.get('recordedUnits') as number) ?? 0) : 0);
  }
  let undone = 0;
  for (const p of plans) {
    const lot = live.find((d) => d.id === p.lotId)!;
    const lineId = lot.get('lineId') as string;
    const taskId = lot.get('taskId') as string | undefined;
    const lineRef = doc(db, 'receipts', receiptId, 'lines', lineId);
    await undoReceiptLot(db, actor, {
      lotId: p.lotId,
      extra: (batch, _op, units) => {
        const remaining = (left.get(lineId) ?? 0) - units;
        left.set(lineId, remaining);
        batch.update(lineRef, {
          recordedUnits: increment(-units),
          ...(remaining <= 0 ? { productId: null, productIds: [] } : {}),
          updatedAt: serverTimestamp(),
        });
        if (taskId && portions.has(taskId)) {
          batch.update(doc(db, 'receipts', receiptId, 'tasks', taskId), { recorded: increment(-units), updatedAt: serverTimestamp() });
        }
      },
    });
    undone += p.units;
  }
  return undone;
}

/** Takes back every piece a line placed or matched, so the line can be edited, re-placed or deleted. */
export async function undoLine(db: Firestore, actor: Actor, receiptId: string, line: ReceiptLine): Promise<number> {
  const lotsSnap = await getDocs(
    query(collection(db, 'acquisitions'), where('receiptId', '==', receiptId), where('lineId', '==', line.id)),
  );
  return undoLots(db, actor, receiptId, lotsSnap.docs);
}

/** A correction that changes a line's pieces or money re-prices every piece, so placed pieces have to come back first. */
export function correctionNeedsUndo(line: ReceiptLine, patch: Partial<ReceiptLine>): boolean {
  if (line.recordedUnits <= 0) return false;
  const next = { ...line, ...patch };
  return next.expectedUnits !== line.expectedUnits || lineTotal(next) !== lineTotal(line);
}

/**
 * Corrects a line that was read or typed wrong (quantity up or down, prices).
 * If pieces were already placed and the change alters the pieces or the
 * line's money, they are taken back out first (undoLine), so the line can be
 * placed again with every piece priced from the corrected figures. Nothing is
 * written if the undo is refused (pieces moved since).
 * Returns how many placed pieces were taken back.
 */
export async function correctLine(
  db: Firestore,
  actor: Actor | null,
  receiptId: string,
  line: ReceiptLine,
  patch: Partial<Omit<ReceiptLine, 'id'>>,
): Promise<number> {
  let undone = 0;
  if (correctionNeedsUndo(line, patch)) {
    if (!actor) throw new Error('Sign in again to change a line with pieces placed.');
    undone = await undoLine(db, actor, receiptId, line);
  }
  await updateLine(db, receiptId, line.id, patch);
  return undone;
}

/** Deletes a line, taking back any pieces it placed first. Returns how many came back. */
export async function removeLine(db: Firestore, actor: Actor | null, receiptId: string, line: ReceiptLine): Promise<number> {
  // Check the split refusal before undoing anything, so a refused delete changes nothing.
  const tasks = await getDocs(collection(db, 'receipts', receiptId, 'tasks'));
  if (tasks.docs.some((t) => t.get('kind') === 'split' && ((t.get('lineIds') as string[]) ?? []).includes(line.id)))
    throw new Error('This line is split into different items. Undo the split first.');
  let undone = 0;
  if (line.recordedUnits > 0) {
    if (!actor) throw new Error('Sign in again to delete a line with pieces placed.');
    undone = await undoLine(db, actor, receiptId, line);
  }
  await deleteLine(db, receiptId, { ...line, recordedUnits: 0 });
  return undone;
}

/** Takes back what one split portion recorded; the rest of the split is untouched. */
export async function undoPortion(db: Firestore, actor: Actor, receiptId: string, portionId: string): Promise<number> {
  const lotsSnap = await getDocs(
    query(collection(db, 'acquisitions'), where('receiptId', '==', receiptId), where('taskId', '==', portionId)),
  );
  return undoLots(db, actor, receiptId, lotsSnap.docs);
}

/** A receipt can be deleted only while nothing from it is in inventory. */
export function deleteBlockers(lines: ReceiptLine[]): ReceiptLine[] {
  // (Lines set aside as overlap repeats never hold pieces.)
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

/** A line read from photos, ready to save (brief §2: its source and any overlap travel with it). */
export type ReadLineInput = Omit<LineInput, 'class' | 'expectedUnits'> & {
  /** Pre-made id, so overlap pairs can point at each other in the same write. */
  id?: string;
};

/**
 * Lines read from the receipt photo (R01c), added in one write so a receipt
 * never ends up half-filled. `touch` updates existing lines in the same write
 * (an overlap pair with a line already on the receipt).
 */
export async function addLines(
  db: Firestore,
  receiptId: string,
  lines: ReadLineInput[],
  startSeq = 1,
  extra?: { touch?: { lineId: string; patch: Partial<ReceiptLine> }[]; reading?: ReadingMeta },
): Promise<void> {
  if (!lines.length && !extra?.touch?.length && !extra?.reading) return;
  const batch = writeBatch(db);
  lines.forEach(({ id, ...l }, i) => {
    const ref = id ? doc(db, 'receipts', receiptId, 'lines', id) : doc(collection(db, 'receipts', receiptId, 'lines'));
    batch.set(ref, {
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
  for (const t of extra?.touch ?? []) batch.update(doc(db, 'receipts', receiptId, 'lines', t.lineId), { ...t.patch, updatedAt: serverTimestamp() });
  if (extra?.reading) batch.update(doc(db, 'receipts', receiptId), { reading: extra.reading, updatedAt: serverTimestamp() });
  await batch.commit();
}

/** A new line id, made before saving so overlap pairs can name each other. */
export function newLineId(db: Firestore, receiptId: string): string {
  return doc(collection(db, 'receipts', receiptId, 'lines')).id;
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
