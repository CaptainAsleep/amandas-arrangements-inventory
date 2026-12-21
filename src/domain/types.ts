/**
 * Core inventory types. Money is always integer cents; dates are
 * 'YYYY-MM-DD' strings in Amanda's local calendar.
 *
 * Model summary (see IMPLEMENTATION_PLAN.md §3):
 *  - A product is one kind of thing. Identical, interchangeable pieces share
 *    one product and a quantity; unique pieces and arrangements are products
 *    with `tracking: 'unique'` and a quantity of at most 1.
 *  - Quantity lives in holdings: (product, location, status) → qty.
 *    Location and status are independent.
 *  - Purchase history lives in acquisitions (cost lots), independent of
 *    location. Retired units leave holdings; their cost is recorded in a
 *    retirements doc using FIFO or a manual allocation.
 *  - Every stock change writes one movements/{opId} doc in the same batch.
 */

export const STATUSES = ['available', 'damaged', 'unavailable', 'deployed'] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABELS: Record<Status, string> = {
  available: 'Available',
  damaged: 'Damaged',
  unavailable: 'Unavailable',
  deployed: 'Deployed',
};

export type Tracking = 'counted' | 'unique';
export type ProductKind = 'item' | 'arrangement';

export type CostState = 'documented' | 'zero' | 'unknown';

export type AcquisitionSource = 'receipt' | 'unknown' | 'gift' | 'yardSale' | 'oldStock' | 'handmade';

/**
 * Sources a later receipt can claim (R03), in the order it claims them: pieces
 * with no source yet first, then anything she set without a receipt. A thrift
 * find often turns out to have one (Michael, Dec 20), and she can always
 * change her mind. Pieces already on a receipt are never taken from it.
 */
export const MATCHABLE_SOURCES: readonly AcquisitionSource[] = ['unknown', 'yardSale', 'oldStock', 'gift', 'handmade'];

export interface Cost {
  state: CostState;
  /** Per usable unit, in cents. Present only when state is 'documented'. */
  unitCents?: number;
}

export interface Acquisition {
  id: string;
  productId: string;
  units: number;
  source: AcquisitionSource;
  cost: Cost;
  acquiredOn: string | null;
  retailer?: string | null;
  receiptId?: string | null;
  lineId?: string | null;
  /** Split portion the pieces were recorded through (brief §8). */
  taskId?: string | null;
  /** Monotonic tiebreaker for lots acquired on the same day. */
  seq: number;
  lastOp: string;
}

export type AllocationMethod = 'fifo' | 'manual';

export interface AllocationLine {
  /** null = units with no recorded acquisition (should not happen; surfaced if it does). */
  acquisitionId: string | null;
  units: number;
  /** null when the lot's cost is unknown. */
  unitCents: number | null;
}

export interface Retirement {
  id: string;
  productId: string;
  qty: number;
  date: string;
  reason: string;
  fromLocationId: string;
  fromStatus: Status;
  method: AllocationMethod;
  /** Only for method 'manual': what Amanda chose. Kept exactly as entered. */
  manual?: { acquisitionId: string; units: number }[];
  /** Computed snapshot of which lots were drawn and at what cost. */
  allocation: AllocationLine[];
  costRetiredCents: number;
  unknownCostUnits: number;
  lastOp: string;
}

export interface Holding {
  productId: string;
  locationId: string;
  status: Status;
  qty: number;
  lastOp: string;
}

export type MovementType = 'intake' | 'move' | 'status' | 'retire' | 'receiptMatch' | 'undo' | 'arrangementMove' | 'redate' | 'revalue';

export function holdingId(productId: string, locationId: string, status: Status): string {
  return `${productId}__${locationId}__${status}`;
}

/**
 * Arrangements (Amanda, Dec 16) are locations whose ids start with this
 * prefix. Pieces inside one keep their own identity, quantity, purchases and
 * status, but aren't available for individual use until she takes them out.
 * The prefix lets stock writes tell that without an extra read.
 */
export const ARRANGEMENT_PREFIX = 'arr-';
export const isArrangementId = (locationId: string): boolean => locationId.startsWith(ARRANGEMENT_PREFIX);

/** Whether pieces held here with this status count as available individually. */
export function countsAvailable(locationId: string, status: Status): boolean {
  return status === 'available' && !isArrangementId(locationId);
}

/**
 * Owned = everything not retired. Available = status 'available' and not
 * inside an arrangement.
 */
export function countsToward(status: Status, locationId = ''): { owned: 1; available: 0 | 1 } {
  return { owned: 1, available: countsAvailable(locationId, status) ? 1 : 0 };
}
