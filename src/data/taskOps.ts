/**
 * Writes for cataloging tasks, overlap decisions and store settings (brief §2–8).
 * None of these change a receipt line's printed figures: tasks live in
 * receipts/{id}/tasks, and pieces are always recorded on the lines underneath.
 */
import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { classifyLine, matchDraws, placeDraws, undoLine, undoPortion, type Placement, type ReceiptDoc } from './receiptOps';
import { drawFromTask, normSku, storeKey, type CatalogTask, type StoreSetting, type StoredTask } from '../domain/tasks';
import type { LineClass, ReceiptLine } from '../domain/receipts';
import { StockError, type Actor } from '../domain/stock';

const tasksCol = (db: Firestore, rid: string) => collection(db, 'receipts', rid, 'tasks');

const portionOf = (t: CatalogTask) => (t.kind === 'split' && t.stored ? t.stored.id : null);

// ---------- placing, linking and undoing through a task ----------

/**
 * Places a task's pieces (R02, R08): each destination's pieces are drawn from
 * the task's lines in printed order, each line with its own price. Returns
 * how many were placed; anything saved stays saved if a later step fails.
 */
export async function placeFromTask(
  db: Firestore,
  actor: Actor,
  receipt: ReceiptDoc,
  task: CatalogTask,
  productId: string,
  placements: Placement[],
): Promise<number> {
  const want = placements.reduce((n, p) => n + Math.max(0, p.qty), 0);
  if (want > task.remaining) throw new StockError(`Only ${task.remaining} left to place.`);
  if (task.review) throw new StockError('Decide the possible repeat from overlapping photos first.');
  const used = new Map<string, number>();
  let placed = 0;
  for (const p of placements.filter((x) => x.qty > 0)) {
    const draws = drawFromTask(task, p.qty, used).map((d) => ({ lineId: d.line.id, units: d.units }));
    placed += await placeDraws(db, actor, receipt, draws, productId, { locationId: p.locationId, status: p.status }, portionOf(task));
  }
  return placed;
}

/** R03 through a task: links up to `units` of a product's not-yet-sourced pieces to the task's lines. */
export async function matchTaskToStock(
  db: Firestore,
  actor: Actor,
  receipt: ReceiptDoc,
  task: CatalogTask,
  productId: string,
  units: number,
): Promise<{ matched: number; excess: number }> {
  if (task.review) throw new StockError('Decide the possible repeat from overlapping photos first.');
  const draws = drawFromTask(task, units).map((d) => ({ lineId: d.line.id, units: d.units }));
  const matched = await matchDraws(db, actor, receipt, draws, productId, portionOf(task));
  return { matched, excess: units - matched };
}

/** Takes back what a task recorded: a split portion's own pieces, or every piece on its lines. */
export async function undoTask(db: Firestore, actor: Actor, receiptId: string, task: CatalogTask): Promise<number> {
  const portion = portionOf(task);
  if (portion) return undoPortion(db, actor, receiptId, portion);
  let n = 0;
  for (const l of task.lines) if (l.recordedUnits > 0) n += await undoLine(db, actor, receiptId, l);
  return n;
}

/** Supplies or Personal for every line of a whole-line task (R01b). */
export async function classifyTask(db: Firestore, receiptId: string, task: CatalogTask, cls: LineClass): Promise<void> {
  if (task.kind === 'split') throw new Error('A split portion is part of a line. Separate the split to mark the line.');
  if (cls !== 'inventory' && task.recorded > 0) throw new Error('Pieces from this are already in inventory.');
  for (const l of task.lines) if (l.class !== cls) await classifyLine(db, receiptId, l, cls);
}

// ---------- combining, separating and splitting ----------

/**
 * "Combine for cataloging" (§7): whole lines from one receipt become one task.
 * Picking an existing combined task folds it in. Prices may differ; nothing
 * on the lines changes, and pieces already placed stay counted on their lines.
 */
export async function combineTasks(db: Firestore, receiptId: string, tasks: CatalogTask[]): Promise<string> {
  if (tasks.some((t) => t.kind === 'split')) throw new Error('Separate the split first, then combine.');
  const lineIds = [...new Set(tasks.flatMap((t) => t.lines.map((l) => l.id)))];
  if (lineIds.length < 2) throw new Error('Choose at least two lines to combine.');
  const batch = writeBatch(db);
  for (const t of tasks) if (t.kind === 'combine' && t.stored) batch.delete(doc(tasksCol(db, receiptId), t.stored.id));
  const ref = doc(tasksCol(db, receiptId));
  batch.set(ref, { kind: 'combine', lineIds, createdAt: serverTimestamp() });
  await batch.commit();
  return ref.id;
}

/**
 * Back to the original receipt lines (§7 undo, §8 last point). Safe at any
 * time: pieces already recorded stay recorded on their lines, so the lines
 * show exactly what's left.
 *   auto    → this receipt stops combining that item number
 *   combine → the combined task goes
 *   split   → every portion of that split goes
 */
export async function separateTask(db: Firestore, receipt: ReceiptDoc, task: CatalogTask, siblings: StoredTask[] = []): Promise<void> {
  if (task.kind === 'auto') {
    await updateDoc(doc(db, 'receipts', receipt.id), { autoOff: arrayUnion(normSku(task.itemNumber)), updatedAt: serverTimestamp() });
    return;
  }
  if (!task.stored) return;
  const batch = writeBatch(db);
  if (task.kind === 'split') {
    const key = task.stored.splitId ?? task.stored.id;
    const all = siblings.filter((s) => (s.splitId ?? s.id) === key);
    for (const s of all.length ? all : [task.stored]) batch.delete(doc(tasksCol(db, receipt.id), s.id));
  } else batch.delete(doc(tasksCol(db, receipt.id), task.stored.id));
  await batch.commit();
}

/**
 * Undoes "Separate into receipt lines" on an item number this receipt had
 * combined for her (Michael, Dec 20): the lines with that number group again.
 * Pieces already recorded stay recorded on their lines.
 */
export async function rejoinAuto(db: Firestore, receiptId: string, itemNumber: string): Promise<void> {
  await updateDoc(doc(db, 'receipts', receiptId), { autoOff: arrayRemove(normSku(itemNumber)), updatedAt: serverTimestamp() });
}

export interface PortionInput {
  units: number;
  label?: string;
}

/**
 * Splits what's left of a task into portions that become separate items
 * (§8): an assorted pack by color, or four different things rung up as one
 * line. The portions must add up to exactly what's left. Pieces already
 * recorded keep their place; a portion that has some keeps them and only its
 * remainder is split.
 */
export async function splitTask(db: Firestore, receiptId: string, task: CatalogTask, portions: PortionInput[]): Promise<string> {
  const clean = portions.filter((p) => p.units > 0);
  if (clean.length < 2) throw new Error('Split into at least two parts.');
  if (clean.some((p) => !Number.isInteger(p.units))) throw new Error('Use whole pieces.');
  const sum = clean.reduce((n, p) => n + p.units, 0);
  if (sum !== task.remaining) throw new Error(`The parts come to ${sum}; there ${task.remaining === 1 ? 'is' : 'are'} ${task.remaining} to split.`);
  if (task.review) throw new Error('Decide the possible repeat from overlapping photos first.');

  const batch = writeBatch(db);
  let splitId: string;
  let lineIds: string[];
  if (task.kind === 'split' && task.stored) {
    splitId = task.stored.splitId ?? task.stored.id;
    lineIds = task.stored.lineIds;
    const ref = doc(tasksCol(db, receiptId), task.stored.id);
    if ((task.stored.recorded ?? 0) > 0) batch.update(ref, { units: task.stored.recorded, updatedAt: serverTimestamp() });
    else batch.delete(ref);
  } else {
    splitId = doc(tasksCol(db, receiptId)).id;
    lineIds = task.lines.filter((l) => l.expectedUnits - l.recordedUnits > 0).map((l) => l.id);
    if (task.kind === 'combine' && task.stored) batch.delete(doc(tasksCol(db, receiptId), task.stored.id));
  }
  const base = Date.now();
  clean.forEach((p, i) => {
    batch.set(doc(tasksCol(db, receiptId)), {
      kind: 'split',
      splitId,
      lineIds,
      units: p.units,
      label: (p.label ?? '').trim(),
      recorded: 0,
      order: base + i,
      createdAt: serverTimestamp(),
    });
  });
  await batch.commit();
  return splitId;
}

// ---------- overlap decisions (§2) ----------

/**
 * Count once: the later reading of the pair is set aside (kept, restorable).
 * Keep both: both count as separate purchases. Neither changes any printed
 * figure; both readings and their photo references stay.
 */
export async function resolveOverlap(
  db: Firestore,
  receiptId: string,
  line: ReceiptLine,
  other: ReceiptLine | null,
  choice: 'countOnce' | 'keepBoth',
  stored: StoredTask[] = [],
): Promise<void> {
  const ref = (l: ReceiptLine) => doc(db, 'receipts', receiptId, 'lines', l.id);
  const batch = writeBatch(db);
  if (choice === 'keepBoth') {
    for (const l of [line, other].filter((x): x is ReceiptLine => Boolean(x))) {
      batch.update(ref(l), { excluded: false, 'overlap.state': 'keepBoth', updatedAt: serverTimestamp() });
    }
    await batch.commit();
    return;
  }
  // Set aside the later reading unless it already has pieces recorded.
  const pair = [line, other].filter((x): x is ReceiptLine => Boolean(x)).sort((a, b) => b.seq - a.seq);
  const drop = pair.find((l) => l.recordedUnits === 0);
  if (!drop) throw new Error('Both lines already have pieces placed. Undo one first.');
  const keep = pair.find((l) => l !== drop);
  for (const t of stored) {
    if (!t.lineIds.includes(drop.id)) continue;
    if (t.kind === 'split') throw new Error('This line is split into different items. Separate the split first.');
    const rest = t.lineIds.filter((x) => x !== drop.id);
    if (rest.length > 1) batch.update(doc(tasksCol(db, receiptId), t.id), { lineIds: rest });
    else batch.delete(doc(tasksCol(db, receiptId), t.id));
  }
  batch.update(ref(drop), { excluded: true, 'overlap.state': 'countOnce', updatedAt: serverTimestamp() });
  if (keep) batch.update(ref(keep), { excluded: false, 'overlap.state': 'countOnce', updatedAt: serverTimestamp() });
  await batch.commit();
}

/**
 * Amanda has looked at a repeat the app set aside on its own and agrees it is
 * one printed line photographed twice (Michael, Dec 16). Which reading stays
 * set aside doesn't change; the pair is just marked as her decision
 * ('countOnce'), so it no longer reads as waiting for a look.
 */
export async function confirmOverlap(db: Firestore, receiptId: string, line: ReceiptLine, other: ReceiptLine | null): Promise<void> {
  const batch = writeBatch(db);
  for (const l of [line, other].filter((x): x is ReceiptLine => Boolean(x))) {
    batch.update(doc(db, 'receipts', receiptId, 'lines', l.id), { 'overlap.state': 'countOnce', updatedAt: serverTimestamp() });
  }
  await batch.commit();
}

// ---------- stores (§6) ----------

/** settings/stores: { stores: { <storeKey>: StoreSetting } } */
export async function saveStoreSetting(db: Firestore, retailer: string, setting: StoreSetting): Promise<void> {
  const key = storeKey(retailer);
  if (!key) throw new Error('This receipt has no store name.');
  const ref = doc(db, 'settings', 'stores');
  const snap = await getDoc(ref);
  const stores = { ...((snap.exists() ? snap.get('stores') : {}) as Record<string, StoreSetting>) };
  stores[key] = {
    name: setting.name.trim() || retailer,
    itemNumbers: setting.itemNumbers,
    assorted: [...new Set(setting.assorted.map((s) => s.trim()).filter(Boolean))],
  };
  await setDoc(ref, { stores, updatedAt: serverTimestamp() }, { merge: true });
}
