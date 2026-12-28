/**
 * Cataloging tasks (brief §4–9).
 *
 * Three things are kept apart:
 *   receipt lines    — the financial record, exactly as printed (never changed here)
 *   cataloging tasks — the units of work Amanda does: one task can cover several
 *                      lines (the same product rung up separately) or part of one
 *                      (an assorted pack split into different products)
 *   inventory items  — products, with their pieces in totes (unchanged)
 *
 * A task never holds money or pieces of its own. Its totals are worked out
 * from its lines, and placing pieces from it records them on the lines
 * underneath (with each line's own price), so consolidating, splitting or
 * separating can never change a receipt's figures or count a piece twice.
 *
 * Tasks come from three places:
 *   - a single line (the default: no stored record at all)
 *   - automatic: lines with the same product-specific item number on one
 *     receipt, at a store whose item numbers identify products (worked out, not stored)
 *   - stored: Amanda's own "Combine for cataloging", or a split into portions
 */
import { lineTotal, needsOverlapReview, remainingUnits, type LineClass, type LineState, type ReceiptLine } from './receipts';
import { similarText } from '../media/overlap';

// ---------- stores: what their printed item numbers mean ----------

/**
 * product    — one number per product (At Home, once confirmed on real receipts)
 * department — a department or generic code shared by unrelated things (Hobby Lobby's 104000000)
 * unknown    — not established yet: lines stay separate (the default for any store)
 */
export type ItemNumberMode = 'product' | 'department' | 'unknown';

export interface StoreSetting {
  /** The store's name as Amanda sees it. */
  name: string;
  itemNumbers: ItemNumberMode;
  /** Numbers this store uses for assorted merchandise: never combined automatically. */
  assorted: string[];
}

/** Built-in starting points, until Amanda changes them. */
export const STORE_DEFAULTS: Record<string, StoreSetting> = {
  hobbylobby: { name: 'Hobby Lobby', itemNumbers: 'department', assorted: [] },
};

/** "HOBBY LOBBY #312", "Hobby Lobby" → "hobbylobby". */
export const storeKey = (s: string | null | undefined): string =>
  (s ?? '')
    .toLowerCase()
    .replace(/#\s*\d+/g, '')
    .replace(/[^a-z0-9]/g, '');

export function storeSetting(retailer: string, saved: Record<string, StoreSetting> | null | undefined): StoreSetting {
  const key = storeKey(retailer);
  return saved?.[key] ?? STORE_DEFAULTS[key] ?? { name: retailer.replace(/\s*#\s*\d+\s*$/, '').trim(), itemNumbers: 'unknown', assorted: [] };
}

export const ITEM_NUMBER_LABELS: Record<ItemNumberMode, string> = {
  product: 'Product-specific',
  department: 'Department / Generic',
  unknown: 'Unknown',
};

export const normSku = (s: string | null | undefined) => (s ?? '').replace(/[^0-9a-z]/gi, '').toLowerCase();

// ---------- stored tasks ----------

/** receipts/{id}/tasks/{taskId} */
export interface StoredTask {
  id: string;
  /** combine: whole lines worked as one. split: a portion of a pool of lines. */
  kind: 'combine' | 'split';
  /** The lines it covers, in printed order. For a split, the shared pool. */
  lineIds: string[];
  /** Split only: usable pieces in this portion. */
  units?: number;
  /** Split only: the portions made together share this id. */
  splitId?: string;
  /** Split only: Amanda's word for this portion ("Red"). */
  label?: string;
  /** Split only: pieces recorded through this portion. */
  recorded?: number;
  /** Split only: the portion's place in the split, as Amanda entered them. */
  order?: number;
}

export type TaskKind = 'line' | 'auto' | 'combine' | 'split';

export interface CatalogTask {
  /** line:<lineId> · auto:<sku> · task:<storedId> */
  id: string;
  kind: TaskKind;
  stored: StoredTask | null;
  /** Underlying receipt lines, in printed order. */
  lines: ReceiptLine[];
  itemNumber: string;
  description: string;
  /** Usable pieces this task covers. */
  units: number;
  recorded: number;
  remaining: number;
  /** Total actually paid for the lines; for a split portion, its own pieces. Null if unknown (or a portion's share isn't exact). */
  paidCents: number | null;
  /** Regular retail value, when the receipt prints regular prices. */
  regularCents: number | null;
  productIds: string[];
  state: LineState;
  /** All lines' class when they agree. */
  cls: LineClass | 'mixed';
  /** An overlap on one of its lines is waiting for Count once / Keep both. */
  review: boolean;
  /** Sibling portions of the same split (including this one). */
  siblings?: number;
  /** The split no longer adds up (a line was edited after splitting). */
  splitStale?: boolean;
  label?: string;
}

/** A note for Amanda: lines that share an item number but weren't combined. */
export interface SkuConflict {
  itemNumber: string;
  lines: ReceiptLine[];
  reason: 'descriptions' | 'products';
}

const idsOf = (l: ReceiptLine) => [...new Set([...(l.productIds ?? []), ...(l.productId ? [l.productId] : [])])];

/** Descriptions that read as the same product (the same text, a misread letter, or cut short). */
function compatibleDescriptions(lines: ReceiptLine[]): boolean {
  const first = lines[0]!.description;
  return lines.every((l) => similarText(first, l.description, true));
}

function wholeLineTask(id: string, kind: TaskKind, lines: ReceiptLine[], stored: StoredTask | null): CatalogTask {
  const counted = lines.filter((l) => !l.excluded);
  const units = counted.reduce((n, l) => n + (l.class === 'inventory' ? l.expectedUnits : 0), 0);
  const recorded = counted.reduce((n, l) => n + l.recordedUnits, 0);
  const remaining = counted.reduce((n, l) => n + remainingUnits(l), 0);
  const totals = counted.map(lineTotal);
  const paid = totals.some((t) => t === null) ? null : totals.reduce<number>((n, t) => n + t!, 0);
  const hasRegular = counted.some((l) => l.regularPriceCents !== null);
  const regular = hasRegular
    ? counted.every((l) => (l.regularPriceCents ?? l.actualPriceCents) !== null)
      ? counted.reduce((n, l) => n + (l.regularPriceCents ?? l.actualPriceCents)! * l.purchaseQty, 0)
      : null
    : null;
  const classes = new Set(counted.map((l) => l.class));
  const cls = classes.size === 1 ? [...classes][0]! : 'mixed';
  const state: LineState =
    cls !== 'inventory' && cls !== 'mixed'
      ? 'resolved'
      : remaining === 0 && units > 0
        ? 'resolved'
        : recorded > 0
          ? 'partial'
          : 'pending';
  return {
    id,
    kind,
    stored,
    lines,
    itemNumber: lines.find((l) => l.itemNumber)?.itemNumber ?? '',
    description: lines[0]?.description ?? '',
    units,
    recorded,
    remaining,
    paidCents: paid,
    regularCents: regular,
    productIds: [...new Set(counted.flatMap(idsOf))],
    state,
    cls,
    review: counted.some(needsOverlapReview),
  };
}

/**
 * Which items each split portion's pieces went to, from the purchase records
 * (each one names the portion it was placed through). A split receipt line is
 * several different items, and the line itself only knows all of them together
 * (Michael, Dec 28), so a portion's item is always read from here. Records
 * taken back (0 units) don't count.
 */
export function portionProducts(lots: { taskId?: string | null; productId: string; units: number }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const l of lots) {
    if (!l.taskId || l.units <= 0) continue;
    const ids = out.get(l.taskId) ?? [];
    if (!ids.includes(l.productId)) out.set(l.taskId, [...ids, l.productId]);
  }
  return out;
}

/** What a portion's pieces cost, when every line it draws from has the same exact price per piece. */
function portionShare(pool: ReceiptLine[], units: number, amount: (l: ReceiptLine) => number | null): number | null {
  const each = pool.map((l) => {
    const cents = amount(l);
    return cents === null || l.expectedUnits <= 0 ? null : cents / l.expectedUnits;
  });
  const first = each[0] ?? null;
  if (first === null || each.some((c) => c !== first)) return null;
  const cents = first * units;
  return Math.abs(cents - Math.round(cents)) < 1e-6 ? Math.round(cents) : null;
}

export interface BuildOptions {
  store: StoreSetting;
  /** Each split portion's own items (see portionProducts). */
  portionItems?: Map<string, string[]>;
  /** Item numbers Amanda separated back into lines on this receipt. */
  autoOff?: string[];
}

/**
 * The receipt's cataloging tasks, in printed order (by each task's first line).
 * Excluded overlap repeats aren't tasks. Lines in a stored task belong to it;
 * the rest are combined automatically where the store allows, else one task each.
 */
export function buildTasks(lines: ReceiptLine[], stored: StoredTask[], opts: BuildOptions): { tasks: CatalogTask[]; conflicts: SkuConflict[] } {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const live = lines.filter((l) => !l.excluded);
  const claimed = new Set<string>();
  const tasks: CatalogTask[] = [];

  // Stored splits: group portions by splitId so pools are worked out together.
  const splits = new Map<string, StoredTask[]>();
  for (const t of stored) {
    const ls = t.lineIds.map((id) => byId.get(id)).filter((l): l is ReceiptLine => Boolean(l && !l.excluded));
    if (!ls.length) continue;
    if (t.kind === 'combine') {
      if (ls.some((l) => claimed.has(l.id))) continue;
      ls.forEach((l) => claimed.add(l.id));
      tasks.push(wholeLineTask(`task:${t.id}`, 'combine', ls.sort((a, b) => a.seq - b.seq), t));
    } else {
      const key = t.splitId ?? t.id;
      splits.set(key, [...(splits.get(key) ?? []), t]);
    }
  }
  for (const portions of splits.values()) {
    const pool = portions[0]!.lineIds
      .map((id) => byId.get(id))
      .filter((l): l is ReceiptLine => Boolean(l && !l.excluded))
      .sort((a, b) => a.seq - b.seq);
    if (!pool.length || pool.some((l) => claimed.has(l.id))) continue;
    pool.forEach((l) => claimed.add(l.id));
    const poolLeft = pool.reduce((n, l) => n + remainingUnits(l), 0);
    const portionsLeft = portions.reduce((n, p) => n + Math.max(0, (p.units ?? 0) - (p.recorded ?? 0)), 0);
    const whole = wholeLineTask('pool', 'split', pool, null);
    const ordered = [...portions].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));
    for (const p of ordered) {
      const units = p.units ?? 0;
      const recorded = p.recorded ?? 0;
      const remaining = Math.max(0, Math.min(units - recorded, poolLeft));
      tasks.push({
        ...whole,
        id: `task:${p.id}`,
        kind: 'split',
        stored: p,
        units,
        recorded,
        remaining,
        // Its own item and money, never its siblings'.
        productIds: opts.portionItems?.get(p.id) ?? [],
        paidCents: portionShare(pool, units, lineTotal),
        regularCents: portionShare(pool, units, (l) => (l.regularPriceCents === null ? null : l.regularPriceCents * l.purchaseQty)),
        state: remaining === 0 && units > 0 ? 'resolved' : recorded > 0 ? 'partial' : 'pending',
        siblings: portions.length,
        splitStale: portionsLeft !== poolLeft,
        label: p.label,
      });
    }
  }

  // Automatic consolidation: same product-specific item number, same receipt.
  const conflicts: SkuConflict[] = [];
  const auto = new Map<string, ReceiptLine[]>();
  if (opts.store.itemNumbers === 'product') {
    const off = new Set([...(opts.autoOff ?? []), ...opts.store.assorted].map(normSku));
    for (const l of live) {
      const sku = normSku(l.itemNumber);
      // Overlap first, consolidation after (§5): a possible repeat waits for Amanda before it can join anything.
      if (!sku || claimed.has(l.id) || l.class !== 'inventory' || off.has(sku) || needsOverlapReview(l)) continue;
      auto.set(sku, [...(auto.get(sku) ?? []), l]);
    }
    for (const [sku, group] of auto) {
      if (group.length < 2) {
        auto.delete(sku);
        continue;
      }
      // Conflicting product information is flagged, not combined (§6).
      const products = new Set(group.flatMap(idsOf));
      const reason = !compatibleDescriptions(group) ? 'descriptions' : products.size > 1 ? 'products' : null;
      if (reason) {
        conflicts.push({ itemNumber: group[0]!.itemNumber, lines: group, reason });
        auto.delete(sku);
        continue;
      }
      group.forEach((l) => claimed.add(l.id));
      tasks.push(wholeLineTask(`auto:${sku}`, 'auto', group, null));
    }
  }

  for (const l of live) if (!claimed.has(l.id)) tasks.push(wholeLineTask(`line:${l.id}`, 'line', [l], null));

  const first = (t: CatalogTask) => Math.min(...t.lines.map((l) => l.seq));
  // Stable: portions of one split keep their order.
  tasks.sort((a, b) => first(a) - first(b));
  return { tasks, conflicts };
}

export interface ChecklistCounts {
  /** Tasks with pieces still to place, or an overlap to decide. */
  tasksRemaining: number;
  tasks: number;
  /** Lines counted on the receipt (overlap repeats set aside aren't). */
  lines: number;
  piecesToPlace: number;
  reviews: number;
}

export function checklistCounts(tasks: CatalogTask[], lines: ReceiptLine[]): ChecklistCounts {
  return {
    tasksRemaining: tasks.filter((t) => t.state !== 'resolved' || t.review).length,
    tasks: tasks.length,
    lines: lines.filter((l) => !l.excluded).length,
    piecesToPlace: tasks.reduce((n, t) => n + t.remaining, 0),
    reviews: tasks.filter((t) => t.review).length,
  };
}

// ---------- drawing pieces from a task's lines ----------

export interface Draw {
  line: ReceiptLine;
  units: number;
}

/**
 * Which lines `k` pieces placed from a task come from: lines in printed order,
 * each up to what it has left. A split portion draws from its shared pool.
 */
export function drawFromTask(task: Pick<CatalogTask, 'lines' | 'remaining'>, k: number, used = new Map<string, number>()): Draw[] {
  let need = Math.min(k, task.remaining);
  const out: Draw[] = [];
  for (const l of task.lines) {
    if (need <= 0) break;
    const left = remainingUnits(l) - (used.get(l.id) ?? 0);
    const take = Math.min(left, need);
    if (take <= 0) continue;
    out.push({ line: l, units: take });
    used.set(l.id, (used.get(l.id) ?? 0) + take);
    need -= take;
  }
  return out;
}

/**
 * The exact cents for `k` more pieces of a line, so that once every piece is
 * recorded the line's lots add up to its printed total to the cent (brief §8):
 * the last pieces take whatever rounding is left.
 */
export function exactShare(totalCents: number, expectedUnits: number, recordedUnits: number, recordedCents: number, k: number): number {
  const leftUnits = expectedUnits - recordedUnits;
  const leftCents = Math.max(0, totalCents - recordedCents);
  if (leftUnits <= 0) return 0;
  if (k >= leftUnits) return leftCents;
  return Math.round((leftCents * k) / leftUnits);
}

/** `cents` over `k` pieces as at most two unit prices (e.g. $10.00 / 3 → 1 at $3.34 + 2 at $3.33). */
export function priceTiers(cents: number, k: number): { units: number; unitCents: number }[] {
  if (k <= 0) return [];
  const base = Math.floor(cents / k);
  const extra = cents - base * k;
  return [
    ...(extra > 0 ? [{ units: extra, unitCents: base + 1 }] : []),
    ...(k - extra > 0 ? [{ units: k - extra, unitCents: base }] : []),
  ];
}

/**
 * Lines that can be combined by hand: inventory lines not in a split. Lines
 * already placed qualify too (Michael, Dec 20), so separating can always be
 * put back; recorded pieces stay recorded on their lines.
 */
export function canCombine(t: CatalogTask): boolean {
  return t.kind !== 'split' && t.cls === 'inventory';
}
