/**
 * Stock operations. Every change to quantity, purchase history or retirement
 * is ONE atomic batched write containing:
 *   - a movements/{opId} ledger entry (create-only), and
 *   - the holdings / product counters / acquisitions / retirements it affects,
 *     each stamped with lastOp = opId.
 * The security rules refuse any of those writes unless that movement is
 * created in the same batch, so stock cannot change without a ledger entry,
 * and re-sending the same opId (a double tap, a retry) is refused as a whole.
 *
 * Quantities use increment(), which merges safely and keeps working when
 * offline support arrives later (Firestore transactions do not work offline).
 */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type Firestore,
  type WriteBatch,
} from 'firebase/firestore';
import { allocateRetirements, AllocationError, lotOrder, type RetirementForAllocation } from './fifo';
import {
  MATCHABLE_SOURCES,
  countsAvailable,
  isArrangementId,
  holdingId,
  type Acquisition,
  type AcquisitionSource,
  type Cost,
  type MovementType,
  type ProductKind,
  type Retirement,
  type Status,
  type Tracking,
} from './types';

export interface Actor {
  /** Lower-cased email of the signed-in editor. */
  email: string;
}

export class StockError extends Error {}
export { AllocationError };

export function newOpId(): string {
  return crypto.randomUUID();
}

function assertQty(qty: number): void {
  if (!Number.isInteger(qty) || qty <= 0) throw new StockError('Quantity must be a whole number above zero.');
}

// ---------- low-level batch helpers ----------

function writeMovement(
  db: Firestore,
  batch: WriteBatch,
  opId: string,
  actor: Actor,
  type: MovementType,
  data: Record<string, unknown>,
): void {
  batch.set(doc(db, 'movements', opId), { type, ...data, by: actor.email, at: serverTimestamp() });
}

function changeHolding(
  db: Firestore,
  batch: WriteBatch,
  opId: string,
  productId: string,
  locationId: string,
  status: Status,
  delta: number,
): void {
  batch.set(
    doc(db, 'holdings', holdingId(productId, locationId, status)),
    { productId, locationId, status, qty: increment(delta), lastOp: opId, updatedAt: serverTimestamp() },
    { merge: true },
  );
}

function changeCounts(
  db: Firestore,
  batch: WriteBatch,
  opId: string,
  productId: string,
  ownedDelta: number,
  availableDelta: number,
): void {
  if (ownedDelta === 0 && availableDelta === 0) return;
  batch.update(doc(db, 'products', productId), {
    ownedQty: increment(ownedDelta),
    availableQty: increment(availableDelta),
    lastOp: opId,
    updatedAt: serverTimestamp(),
  });
}

async function readHoldingQty(db: Firestore, productId: string, locationId: string, status: Status): Promise<number> {
  const snap = await getDoc(doc(db, 'holdings', holdingId(productId, locationId, status)));
  return snap.exists() ? (snap.get('qty') as number) : 0;
}

async function readLots(db: Firestore, productId: string): Promise<Acquisition[]> {
  const snap = await getDocs(query(collection(db, 'acquisitions'), where('productId', '==', productId)));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Acquisition, 'id'>) }));
}

async function readRetirements(db: Firestore, productId: string): Promise<Retirement[]> {
  const snap = await getDocs(query(collection(db, 'retirements'), where('productId', '==', productId)));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Retirement, 'id'>) }));
}

/**
 * Replay the cost allocation for every retirement of a product and add an
 * update for each stored snapshot that changed. Manual choices never change.
 */
function rewriteChangedAllocations(
  db: Firestore,
  batch: WriteBatch,
  opId: string,
  lots: Acquisition[],
  retirements: RetirementForAllocation[],
  stored: Map<string, Retirement>,
  skipId?: string,
) {
  const results = allocateRetirements(lots, retirements);
  for (const [id, res] of results) {
    if (id === skipId) continue;
    const prev = stored.get(id);
    if (!prev) continue;
    const same =
      prev.costRetiredCents === res.costRetiredCents &&
      prev.unknownCostUnits === res.unknownCostUnits &&
      JSON.stringify(prev.allocation) === JSON.stringify(res.allocation);
    if (!same) {
      batch.update(doc(db, 'retirements', id), {
        allocation: res.allocation,
        costRetiredCents: res.costRetiredCents,
        unknownCostUnits: res.unknownCostUnits,
        lastOp: opId,
      });
    }
  }
  return results;
}

// ---------- products ----------

export interface NewProduct {
  name: string;
  kind?: ProductKind;
  tracking?: Tracking;
  description?: string;
  categoryId?: string | null;
  /** Category fields (classification v1.1). */
  attrs?: Record<string, unknown>;
  colors?: string[];
  seasons?: string[];
  holidays?: string[];
  packingGroupId?: string | null;
  status?: 'draft' | 'active';
}

/** Creates a product with zero stock. Only a name is required (drafts allowed, R05). */
export async function createProduct(db: Firestore, input: NewProduct, id: string = newOpId()): Promise<string> {
  if (!input.name.trim()) throw new StockError('A product needs a name.');
  // A Finished Arrangement is one record per distinct piece (v1.1 §4.9).
  const kind = input.kind ?? (input.categoryId === 'finished-arrangements' ? 'arrangement' : 'item');
  const batch = writeBatch(db);
  batch.set(doc(db, 'products', id), {
    name: input.name.trim(),
    description: input.description ?? '',
    kind,
    tracking: input.tracking ?? (kind === 'arrangement' ? 'unique' : 'counted'),
    categoryId: input.categoryId ?? null,
    attrs: input.attrs ?? {},
    colors: input.colors ?? [],
    seasons: input.seasons ?? [],
    holidays: input.holidays ?? [],
    packingGroupId: input.packingGroupId ?? null,
    status: input.status ?? 'draft',
    ownedQty: 0,
    availableQty: 0,
    version: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
  return id;
}

// ---------- adding stock ----------

export interface AcquisitionInput {
  source: AcquisitionSource;
  cost: Cost;
  acquiredOn?: string | null;
  retailer?: string | null;
  receiptId?: string | null;
  lineId?: string | null;
  /** The cataloging task the pieces were recorded through, when it was a split portion. */
  taskId?: string | null;
}

export interface AddStockInput {
  productId: string;
  locationId: string;
  qty: number;
  status?: Status;
  /** Where these units came from. Default: unknown source, unknown cost. */
  acquisition?: AcquisitionInput;
  opId?: string;
  /** Extra writes that must land in the same atomic batch (e.g. receipt line progress). */
  extra?: (batch: WriteBatch, opId: string) => void;
}

/**
 * Records units that physically exist now: one holding change plus one cost
 * lot. Tote-first cataloging uses the default (unknown source), which a
 * receipt can claim later without adding stock (R03).
 */
export async function addStock(db: Firestore, actor: Actor, input: AddStockInput): Promise<string> {
  assertQty(input.qty);
  const status = input.status ?? 'available';
  const opId = input.opId ?? newOpId();
  const acq: AcquisitionInput = input.acquisition ?? { source: 'unknown', cost: { state: 'unknown' } };
  if (acq.cost.state === 'documented' && !(Number.isInteger(acq.cost.unitCents) && acq.cost.unitCents! >= 0)) {
    throw new StockError('A documented cost needs a unit price in cents.');
  }

  const product = await getDoc(doc(db, 'products', input.productId));
  if (!product.exists()) throw new StockError('That product does not exist.');
  if (product.get('tracking') === 'unique' && (product.get('ownedQty') as number) + input.qty > 1) {
    throw new StockError('A unique piece can only be recorded once.');
  }

  const batch = writeBatch(db);
  writeMovement(db, batch, opId, actor, 'intake', {
    productId: input.productId,
    toLocationId: input.locationId,
    toStatus: status,
    qty: input.qty,
    source: acq.source,
  });
  changeHolding(db, batch, opId, input.productId, input.locationId, status, input.qty);
  changeCounts(db, batch, opId, input.productId, input.qty, countsAvailable(input.locationId, status) ? input.qty : 0);
  batch.set(doc(db, 'acquisitions', opId), {
    productId: input.productId,
    units: input.qty,
    source: acq.source,
    cost: acq.cost.state === 'documented' ? acq.cost : { state: acq.cost.state },
    acquiredOn: acq.acquiredOn ?? null,
    retailer: acq.retailer ?? null,
    receiptId: acq.receiptId ?? null,
    lineId: acq.lineId ?? null,
    ...(acq.taskId ? { taskId: acq.taskId } : {}),
    seq: Date.now(),
    lastOp: opId,
  });
  input.extra?.(batch, opId);
  await batch.commit();
  return opId;
}

// ---------- moving and changing status ----------

export interface TransferInput {
  productId: string;
  qty: number;
  from: { locationId: string; status: Status };
  to: { locationId: string; status: Status };
  note?: string;
  opId?: string;
}

/**
 * Moves units between locations and/or changes their status in one step
 * (for example: 2 vases from tote 004, available → client home, deployed).
 * Total owned never changes; purchase history is untouched (R08).
 */
export async function transfer(db: Firestore, actor: Actor, input: TransferInput): Promise<string> {
  assertQty(input.qty);
  const { from, to } = input;
  if (from.locationId === to.locationId && from.status === to.status) {
    throw new StockError('Choose a different location or status.');
  }
  const have = await readHoldingQty(db, input.productId, from.locationId, from.status);
  if (have < input.qty) throw new StockError(`Only ${have} there to move.`);

  const opId = input.opId ?? newOpId();
  const batch = writeBatch(db);
  writeMovement(db, batch, opId, actor, from.locationId === to.locationId ? 'status' : 'move', {
    productId: input.productId,
    fromLocationId: from.locationId,
    fromStatus: from.status,
    toLocationId: to.locationId,
    toStatus: to.status,
    qty: input.qty,
    note: input.note ?? null,
  });
  changeHolding(db, batch, opId, input.productId, from.locationId, from.status, -input.qty);
  changeHolding(db, batch, opId, input.productId, to.locationId, to.status, input.qty);
  const availDelta =
    (countsAvailable(to.locationId, to.status) ? input.qty : 0) - (countsAvailable(from.locationId, from.status) ? input.qty : 0);
  changeCounts(db, batch, opId, input.productId, 0, availDelta);
  await batch.commit();
  return opId;
}

export const moveStock = (
  db: Firestore,
  actor: Actor,
  i: { productId: string; fromLocationId: string; toLocationId: string; status?: Status; qty: number; opId?: string },
) =>
  transfer(db, actor, {
    productId: i.productId,
    qty: i.qty,
    from: { locationId: i.fromLocationId, status: i.status ?? 'available' },
    to: { locationId: i.toLocationId, status: i.status ?? 'available' },
    opId: i.opId,
  });

export const changeStatus = (
  db: Firestore,
  actor: Actor,
  i: { productId: string; locationId: string; from: Status; to: Status; qty: number; note?: string; opId?: string },
) =>
  transfer(db, actor, {
    productId: i.productId,
    qty: i.qty,
    from: { locationId: i.locationId, status: i.from },
    to: { locationId: i.locationId, status: i.to },
    note: i.note,
    opId: i.opId,
  });

// ---------- retiring ----------

export interface RetireInput {
  productId: string;
  locationId: string;
  status: Status;
  qty: number;
  reason: string;
  /** 'YYYY-MM-DD' */
  date: string;
  /** When Amanda knows which purchases these came from (clarification 2D). */
  manual?: { acquisitionId: string; units: number }[];
  opId?: string;
}

/**
 * Permanently removes units from the collection. Nothing is deleted: the
 * retirement records date, quantity, reason and the historical cost drawn
 * from purchase lots (FIFO unless chosen manually), and every purchase and
 * receipt stays attached to the product (clarification 2C).
 * Also used for downward count corrections, with a reason such as "Miscount".
 */
export async function retireStock(db: Firestore, actor: Actor, input: RetireInput): Promise<string> {
  assertQty(input.qty);
  if (!input.reason.trim()) throw new StockError('Give a reason for retiring.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new StockError('Date must be YYYY-MM-DD.');
  const have = await readHoldingQty(db, input.productId, input.locationId, input.status);
  if (have < input.qty) throw new StockError(`Only ${have} there to retire.`);

  const opId = input.opId ?? newOpId();
  const [lots, existing] = await Promise.all([readLots(db, input.productId), readRetirements(db, input.productId)]);
  const method = input.manual?.length ? 'manual' : 'fifo';
  const all: RetirementForAllocation[] = [
    ...existing.map((r) => ({ id: r.id, qty: r.qty, date: r.date, method: r.method, manual: r.manual })),
    { id: opId, qty: input.qty, date: input.date, method, manual: input.manual },
  ];

  const batch = writeBatch(db);
  const results = rewriteChangedAllocations(db, batch, opId, lots, all, new Map(existing.map((r) => [r.id, r])), opId);
  const mine = results.get(opId)!;

  writeMovement(db, batch, opId, actor, 'retire', {
    productId: input.productId,
    fromLocationId: input.locationId,
    fromStatus: input.status,
    qty: input.qty,
    reason: input.reason.trim(),
  });
  changeHolding(db, batch, opId, input.productId, input.locationId, input.status, -input.qty);
  changeCounts(db, batch, opId, input.productId, -input.qty, countsAvailable(input.locationId, input.status) ? -input.qty : 0);
  batch.set(doc(db, 'retirements', opId), {
    productId: input.productId,
    qty: input.qty,
    date: input.date,
    reason: input.reason.trim(),
    fromLocationId: input.locationId,
    fromStatus: input.status,
    method,
    ...(method === 'manual' ? { manual: input.manual } : {}),
    allocation: mine.allocation,
    costRetiredCents: mine.costRetiredCents,
    unknownCostUnits: mine.unknownCostUnits,
    lastOp: opId,
  });
  await batch.commit();
  return opId;
}

// ---------- matching a receipt to stock already recorded ----------

export interface MatchReceiptInput {
  productId: string;
  /** Usable units on the receipt line that belong to this product. */
  units: number;
  receiptId: string;
  lineId: string;
  taskId?: string | null;
  retailer?: string | null;
  acquiredOn: string | null;
  cost: Cost;
  opId?: string;
  /** Extra writes for the same atomic batch, given the units actually matched. */
  extra?: (batch: WriteBatch, opId: string, matched: number) => void;
}

export interface MatchResult {
  opId: string;
  /** Units that now carry this receipt's purchase details. */
  matched: number;
  /** Units on the receipt beyond what was already recorded: place these as new stock. */
  excess: number;
}

/**
 * R03: a receipt found after the pieces were already cataloged from a tote.
 * Converts up to `units` of the product's unknown-source stock into this
 * receipt's purchase lot. No stock is added; holdings are untouched. Pieces
 * with no source go first, then thrift/yard-sale, old stock, gifts, handmade;
 * pieces already on a receipt are never claimed. Units manually allocated
 * to a retirement stay where they are.
 */
export async function matchReceipt(db: Firestore, actor: Actor, input: MatchReceiptInput): Promise<MatchResult> {
  assertQty(input.units);
  const opId = input.opId ?? newOpId();
  const [lots, existing] = await Promise.all([readLots(db, input.productId), readRetirements(db, input.productId)]);

  const pinned = new Map<string, number>();
  for (const r of existing) for (const m of r.manual ?? []) pinned.set(m.acquisitionId, (pinned.get(m.acquisitionId) ?? 0) + m.units);

  const rank = (l: Acquisition) => MATCHABLE_SOURCES.indexOf(l.source);
  const candidates = lots.filter((l) => MATCHABLE_SOURCES.includes(l.source) && l.units > 0).sort((a, b) => rank(a) - rank(b) || lotOrder(a, b));
  let need = input.units;
  const reductions: { id: string; units: number }[] = [];
  for (const lot of candidates) {
    if (need === 0) break;
    const free = lot.units - (pinned.get(lot.id) ?? 0);
    const take = Math.min(free, need);
    if (take <= 0) continue;
    reductions.push({ id: lot.id, units: lot.units - take });
    need -= take;
  }
  const matched = input.units - need;
  if (matched === 0) return { opId, matched: 0, excess: input.units };

  const newLot: Acquisition = {
    id: opId,
    productId: input.productId,
    units: matched,
    source: 'receipt',
    cost: input.cost.state === 'documented' ? input.cost : { state: input.cost.state },
    acquiredOn: input.acquiredOn,
    retailer: input.retailer ?? null,
    receiptId: input.receiptId,
    lineId: input.lineId,
    ...(input.taskId ? { taskId: input.taskId } : {}),
    seq: Date.now(),
    lastOp: opId,
  };
  const updatedLots = lots.map((l) => {
    const r = reductions.find((x) => x.id === l.id);
    return r ? { ...l, units: r.units } : l;
  });

  const batch = writeBatch(db);
  writeMovement(db, batch, opId, actor, 'receiptMatch', {
    productId: input.productId,
    qty: matched,
    receiptId: input.receiptId,
    lineId: input.lineId,
  });
  for (const r of reductions) batch.update(doc(db, 'acquisitions', r.id), { units: r.units, lastOp: opId });
  const { id: _omit, ...lotData } = newLot;
  void _omit;
  batch.set(doc(db, 'acquisitions', opId), lotData);
  rewriteChangedAllocations(
    db,
    batch,
    opId,
    [...updatedLots, newLot],
    existing.map((r) => ({ id: r.id, qty: r.qty, date: r.date, method: r.method, manual: r.manual })),
    new Map(existing.map((r) => [r.id, r])),
  );
  input.extra?.(batch, opId, matched);
  await batch.commit();
  return { opId, matched, excess: input.units - matched };
}

// ---------- undoing what a receipt line recorded ----------

/** The pieces aren't all where they were placed any more, so undoing would be guesswork. */
export class UndoBlocked extends StockError {
  constructor(
    message: string,
    readonly locationId: string | null = null,
    readonly status: Status | null = null,
    readonly have = 0,
    readonly need = 0,
  ) {
    super(message);
  }
}

export interface UndoLotInput {
  /** An acquisitions doc created by placing (intake) or matching a receipt line. */
  lotId: string;
  opId?: string;
  /** Extra writes for the same atomic batch, given the units undone. */
  extra?: (batch: WriteBatch, opId: string, units: number) => void;
}

export interface UndoPlan {
  lotId: string;
  kind: 'intake' | 'receiptMatch';
  units: number;
  locationId: string | null;
  status: Status | null;
}

/** Works out what undoing a lot would take, without writing. */
export async function planUndoLot(db: Firestore, lotId: string): Promise<UndoPlan> {
  const [lot, mv] = await Promise.all([getDoc(doc(db, 'acquisitions', lotId)), getDoc(doc(db, 'movements', lotId))]);
  if (!lot.exists() || !mv.exists()) throw new StockError('That purchase record can’t be found.');
  const kind = mv.get('type') as MovementType;
  if (kind !== 'intake' && kind !== 'receiptMatch') throw new StockError('Only pieces placed or matched from a receipt can be undone.');
  return {
    lotId,
    kind,
    units: lot.get('units') as number,
    locationId: kind === 'intake' ? (mv.get('toLocationId') as string) : null,
    status: kind === 'intake' ? (mv.get('toStatus') as Status) : null,
  };
}

/**
 * Takes back what one receipt placement or match recorded, as one ledgered
 * step (nothing is deleted; history keeps both entries):
 *   placed  → the pieces leave the place they were put, if they're all still
 *             there with the same status; the purchase lot drops to 0 units.
 *   matched → the lot goes back to unknown source, as before the receipt.
 * Earlier FIFO retirements are re-priced. Refused if a retirement was
 * manually costed against this purchase.
 */
export async function undoReceiptLot(db: Firestore, actor: Actor, input: UndoLotInput): Promise<number> {
  const plan = await planUndoLot(db, input.lotId);
  if (plan.units === 0) return 0;
  const lotRef = doc(db, 'acquisitions', input.lotId);
  const productId = (await getDoc(lotRef)).get('productId') as string;
  const [lots, existing] = await Promise.all([readLots(db, productId), readRetirements(db, productId)]);
  if (existing.some((r) => (r.manual ?? []).some((m) => m.acquisitionId === input.lotId))) {
    throw new UndoBlocked('Some of these pieces were retired with this purchase chosen as their cost.');
  }

  const opId = input.opId ?? newOpId();
  const batch = writeBatch(db);
  let updated: Acquisition[];
  if (plan.kind === 'intake') {
    const have = await readHoldingQty(db, productId, plan.locationId!, plan.status!);
    if (have < plan.units) {
      throw new UndoBlocked(`Only ${have} of these ${plan.units} pieces are still where they were placed.`, plan.locationId, plan.status, have, plan.units);
    }
    writeMovement(db, batch, opId, actor, 'undo', {
      productId,
      fromLocationId: plan.locationId,
      fromStatus: plan.status,
      qty: plan.units,
      undoes: input.lotId,
    });
    changeHolding(db, batch, opId, productId, plan.locationId!, plan.status!, -plan.units);
    changeCounts(db, batch, opId, productId, -plan.units, countsAvailable(plan.locationId!, plan.status!) ? -plan.units : 0);
    batch.update(lotRef, { units: 0, undoneBy: opId, lastOp: opId });
    updated = lots.map((l) => (l.id === input.lotId ? { ...l, units: 0 } : l));
  } else {
    writeMovement(db, batch, opId, actor, 'undo', { productId, qty: plan.units, undoes: input.lotId });
    const back = { source: 'unknown' as const, cost: { state: 'unknown' as const }, acquiredOn: null, retailer: null, receiptId: null, lineId: null, taskId: null };
    batch.update(lotRef, { ...back, undoneBy: opId, lastOp: opId });
    updated = lots.map((l) => (l.id === input.lotId ? { ...l, ...back } : l));
  }
  rewriteChangedAllocations(
    db,
    batch,
    opId,
    updated,
    existing.map((r) => ({ id: r.id, qty: r.qty, date: r.date, method: r.method, manual: r.manual })),
    new Map(existing.map((r) => [r.id, r])),
  );
  input.extra?.(batch, opId, plan.units);
  await batch.commit();
  return plan.units;
}

// ---------- moving a whole arrangement ----------

export type ArrangementWithin = { kind: 'home' } | { kind: 'location'; id: string };

/**
 * Moves or deploys an arrangement as a unit (Amanda, Dec 16). Its pieces stay
 * held in the arrangement, so where to find them follows automatically and no
 * quantity, purchase or cost changes. The ledger records the move.
 */
export async function moveArrangement(
  db: Firestore,
  actor: Actor,
  input: { arrangementId: string; from: ArrangementWithin | null; to: ArrangementWithin; opId?: string },
): Promise<string> {
  if (input.to.kind === 'location' && isArrangementId(input.to.id)) throw new StockError('An arrangement can’t go inside another arrangement.');
  const opId = input.opId ?? newOpId();
  const batch = writeBatch(db);
  writeMovement(db, batch, opId, actor, 'arrangementMove', {
    arrangementId: input.arrangementId,
    from: input.from,
    to: input.to,
  });
  batch.update(doc(db, 'locations', input.arrangementId), { within: input.to, lastOp: opId, updatedAt: serverTimestamp() });
  await batch.commit();
  return opId;
}

// ---------- correcting purchase dates ----------

/**
 * Changes the date on purchase lots (Amanda, Dec 16): a hand-entered date
 * that was wrong, or a receipt whose date was corrected. Quantities, costs
 * and places never change. Because retired cost is drawn from the oldest
 * purchases first, every FIFO retirement of the product is re-priced in the
 * same step; manual choices stay as entered. One ledger entry per product.
 * Returns how many lots changed.
 */
export async function redateLots(
  db: Firestore,
  actor: Actor,
  input: { lotIds: string[]; acquiredOn: string | null; note?: string },
): Promise<number> {
  if (input.acquiredOn !== null && !/^\d{4}-\d{2}-\d{2}$/.test(input.acquiredOn)) throw new StockError('Date must be YYYY-MM-DD.');
  const snaps = await Promise.all(input.lotIds.map((id) => getDoc(doc(db, 'acquisitions', id))));
  const byProduct = new Map<string, string[]>();
  for (const s of snaps) {
    if (!s.exists() || (s.get('acquiredOn') ?? null) === input.acquiredOn) continue;
    const pid = s.get('productId') as string;
    byProduct.set(pid, [...(byProduct.get(pid) ?? []), s.id]);
  }
  let changed = 0;
  for (const [productId, ids] of byProduct) {
    const [lots, existing] = await Promise.all([readLots(db, productId), readRetirements(db, productId)]);
    const opId = newOpId();
    const batch = writeBatch(db);
    writeMovement(db, batch, opId, actor, 'redate', {
      productId,
      lotIds: ids,
      fromDates: ids.map((id) => lots.find((l) => l.id === id)?.acquiredOn ?? null),
      toDate: input.acquiredOn,
      note: input.note ?? null,
    });
    for (const id of ids) batch.update(doc(db, 'acquisitions', id), { acquiredOn: input.acquiredOn, lastOp: opId });
    rewriteChangedAllocations(
      db,
      batch,
      opId,
      lots.map((l) => (ids.includes(l.id) ? { ...l, acquiredOn: input.acquiredOn } : l)),
      existing.map((r) => ({ id: r.id, qty: r.qty, date: r.date, method: r.method, manual: r.manual })),
      new Map(existing.map((r) => [r.id, r])),
    );
    await batch.commit();
    changed += ids.length;
  }
  return changed;
}

/**
 * Corrects where pieces came from and what they cost, for pieces entered
 * without a receipt (Michael, Dec 20: a total typed where a per-piece price
 * was meant could not be fixed). Receipt pieces are corrected on the receipt.
 * Retired pieces' costs are worked out again.
 */
export async function revalueLot(
  db: Firestore,
  actor: Actor,
  input: { lotId: string; source: Exclude<AcquisitionSource, 'receipt'>; cost: Cost },
): Promise<void> {
  const snap = await getDoc(doc(db, 'acquisitions', input.lotId));
  if (!snap.exists()) throw new StockError('That purchase record can’t be found.');
  if (snap.get('source') === 'receipt') throw new StockError('These came from a receipt. Fix the price on the receipt line.');
  const cost: Cost =
    input.cost.state === 'documented'
      ? (() => {
          const c = input.cost.unitCents;
          if (c === undefined || !Number.isInteger(c) || c < 0) throw new StockError('Enter a price of $0 or more.');
          return { state: 'documented', unitCents: c };
        })()
      : { state: input.cost.state };
  const productId = snap.get('productId') as string;
  const [lots, existing] = await Promise.all([readLots(db, productId), readRetirements(db, productId)]);
  const before = lots.find((l) => l.id === input.lotId)!;
  const opId = newOpId();
  const batch = writeBatch(db);
  writeMovement(db, batch, opId, actor, 'revalue', {
    productId,
    lotId: input.lotId,
    fromSource: before.source,
    toSource: input.source,
    fromCost: before.cost,
    toCost: cost,
  });
  batch.update(doc(db, 'acquisitions', input.lotId), { source: input.source, cost, lastOp: opId });
  rewriteChangedAllocations(
    db,
    batch,
    opId,
    lots.map((l) => (l.id === input.lotId ? { ...l, source: input.source, cost } : l)),
    existing.map((r) => ({ id: r.id, qty: r.qty, date: r.date, method: r.method, manual: r.manual })),
    new Map(existing.map((r) => [r.id, r])),
  );
  await batch.commit();
}

/** Brings every purchase recorded from a receipt in line with the receipt's (corrected) date. */
export async function redateReceiptLots(db: Firestore, actor: Actor, receiptId: string, date: string | null): Promise<number> {
  const snap = await getDocs(query(collection(db, 'acquisitions'), where('receiptId', '==', receiptId)));
  return redateLots(db, actor, { lotIds: snap.docs.map((d) => d.id), acquiredOn: date, note: 'Receipt date corrected' });
}
