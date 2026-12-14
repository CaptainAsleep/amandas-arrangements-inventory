import type { Acquisition, AllocationLine, AllocationMethod } from './types';

/**
 * Retired-cost allocation (Amanda's clarification 2D).
 *
 * Each acquisition is a cost lot. Retirements draw units from lots:
 *  - method 'manual': exactly the lots Amanda chose (when she knows the origin).
 *  - method 'fifo'  : oldest lots first.
 *
 * The allocation is a pure REPLAY over the product's whole history, so it can
 * be recomputed whenever history changes (for example a receipt matched to
 * old stock after some of it was retired). Manual choices are applied first
 * and never altered; FIFO retirements then take what remains, in date order.
 *
 * Lot order: undated lots (old stock) first, then by acquiredOn, then by seq.
 * Unknown-cost units are reported separately, never priced at $0.
 */

export interface RetirementForAllocation {
  id: string;
  qty: number;
  date: string;
  method: AllocationMethod;
  manual?: { acquisitionId: string; units: number }[];
}

export interface AllocationResult {
  allocation: AllocationLine[];
  costRetiredCents: number;
  unknownCostUnits: number;
}

export class AllocationError extends Error {}

type Lot = Pick<Acquisition, 'id' | 'units' | 'cost' | 'acquiredOn' | 'seq'>;

export function lotOrder(a: Lot, b: Lot): number {
  if (a.acquiredOn === null && b.acquiredOn !== null) return -1;
  if (b.acquiredOn === null && a.acquiredOn !== null) return 1;
  if (a.acquiredOn && b.acquiredOn && a.acquiredOn !== b.acquiredOn) return a.acquiredOn < b.acquiredOn ? -1 : 1;
  return a.seq - b.seq;
}

function unitCentsOf(lot: Lot): number | null {
  if (lot.cost.state === 'zero') return 0;
  if (lot.cost.state === 'documented' && typeof lot.cost.unitCents === 'number') return lot.cost.unitCents;
  return null;
}

function summarize(lines: AllocationLine[]): AllocationResult {
  let cost = 0;
  let unknown = 0;
  for (const l of lines) {
    if (l.unitCents === null) unknown += l.units;
    else cost += l.units * l.unitCents;
  }
  return { allocation: lines, costRetiredCents: cost, unknownCostUnits: unknown };
}

export function allocateRetirements(
  lots: Lot[],
  retirements: RetirementForAllocation[],
): Map<string, AllocationResult> {
  const ordered = [...lots].sort(lotOrder);
  const byId = new Map(ordered.map((l) => [l.id, l]));
  const remaining = new Map(ordered.map((l) => [l.id, l.units]));
  const out = new Map<string, AllocationResult>();

  // 1. Manual allocations are fixed facts: apply them first.
  for (const r of retirements.filter((x) => x.method === 'manual')) {
    const picks = r.manual ?? [];
    const total = picks.reduce((n, p) => n + p.units, 0);
    if (total !== r.qty) throw new AllocationError(`Manual allocation for ${r.qty} units lists ${total}.`);
    const lines: AllocationLine[] = [];
    for (const p of picks) {
      const lot = byId.get(p.acquisitionId);
      if (!lot) throw new AllocationError(`Unknown purchase ${p.acquisitionId}.`);
      const left = remaining.get(lot.id) ?? 0;
      if (p.units > left) throw new AllocationError(`Only ${left} units remain from that purchase.`);
      remaining.set(lot.id, left - p.units);
      lines.push({ acquisitionId: lot.id, units: p.units, unitCents: unitCentsOf(lot) });
    }
    out.set(r.id, summarize(lines));
  }

  // 2. FIFO retirements in date order take the oldest remaining units.
  const fifo = retirements
    .filter((x) => x.method === 'fifo')
    .sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? -1 : 1));
  for (const r of fifo) {
    let need = r.qty;
    const lines: AllocationLine[] = [];
    for (const lot of ordered) {
      if (need === 0) break;
      const left = remaining.get(lot.id) ?? 0;
      if (left === 0) continue;
      const take = Math.min(left, need);
      remaining.set(lot.id, left - take);
      need -= take;
      lines.push({ acquisitionId: lot.id, units: take, unitCents: unitCentsOf(lot) });
    }
    // Units with no lot behind them would mean the acquisition invariant broke.
    // Report them rather than hide them.
    if (need > 0) lines.push({ acquisitionId: null, units: need, unitCents: null });
    out.set(r.id, summarize(lines));
  }
  return out;
}

/** Units still unretired in each lot after all retirements. */
export function remainingByLot(lots: Lot[], retirements: RetirementForAllocation[]): Map<string, number> {
  const result = allocateRetirements(lots, retirements);
  const rem = new Map(lots.map((l) => [l.id, l.units]));
  for (const r of result.values()) {
    for (const line of r.allocation) {
      if (line.acquisitionId) rem.set(line.acquisitionId, (rem.get(line.acquisitionId) ?? 0) - line.units);
    }
  }
  return rem;
}
