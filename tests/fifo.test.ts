import { describe, expect, it } from 'vitest';
import { AllocationError, allocateRetirements, remainingByLot } from '../src/domain/fifo';

const lot = (id: string, units: number, unitCents: number | null, acquiredOn: string | null, seq = 0) => ({
  id,
  units,
  acquiredOn,
  seq,
  cost: unitCents === null ? { state: 'unknown' as const } : unitCents === 0 ? { state: 'zero' as const } : { state: 'documented' as const, unitCents },
});

// Amanda's worked example: A 5 @ $3, B 3 @ $5, C 4 @ $2.
const A = lot('A', 5, 300, '2026-01-10');
const B = lot('B', 3, 500, '2026-03-02');
const C = lot('C', 4, 200, '2026-06-20');

describe('FIFO retired cost (clarification 2D)', () => {
  it("matches Amanda's example: retiring 6 costs $20.00 (5 from A, 1 from B)", () => {
    const r = allocateRetirements([C, A, B], [{ id: 'r1', qty: 6, date: '2026-12-01', method: 'fifo' }]).get('r1')!;
    expect(r.costRetiredCents).toBe(2000);
    expect(r.allocation).toEqual([
      { acquisitionId: 'A', units: 5, unitCents: 300 },
      { acquisitionId: 'B', units: 1, unitCents: 500 },
    ]);
    const rem = remainingByLot([A, B, C], [{ id: 'r1', qty: 6, date: '2026-12-01', method: 'fifo' }]);
    expect(Object.fromEntries(rem)).toEqual({ A: 0, B: 2, C: 4 });
  });

  it('manual override is honored and FIFO works around it', () => {
    const res = allocateRetirements(
      [A, B, C],
      [
        { id: 'm', qty: 2, date: '2026-12-01', method: 'manual', manual: [{ acquisitionId: 'C', units: 2 }] },
        { id: 'f', qty: 6, date: '2026-12-02', method: 'fifo' },
      ],
    );
    expect(res.get('m')!.costRetiredCents).toBe(400);
    expect(res.get('f')!.costRetiredCents).toBe(2000); // A×5 + B×1, unaffected by C
  });

  it('a manual pick that exceeds a lot is refused', () => {
    expect(() =>
      allocateRetirements([A], [{ id: 'm', qty: 6, date: '2026-12-01', method: 'manual', manual: [{ acquisitionId: 'A', units: 6 }] }]),
    ).toThrow(AllocationError);
  });

  it('a manual pick must add up to the quantity retired', () => {
    expect(() =>
      allocateRetirements([A], [{ id: 'm', qty: 3, date: '2026-12-01', method: 'manual', manual: [{ acquisitionId: 'A', units: 2 }] }]),
    ).toThrow(/lists 2/);
  });

  it('undated old stock counts as oldest; unknown cost is reported, not priced at $0', () => {
    const old = lot('old', 2, null, null);
    const r = allocateRetirements([A, old], [{ id: 'r', qty: 3, date: '2026-12-01', method: 'fifo' }]).get('r')!;
    expect(r.allocation[0]).toEqual({ acquisitionId: 'old', units: 2, unitCents: null });
    expect(r.unknownCostUnits).toBe(2);
    expect(r.costRetiredCents).toBe(300);
  });

  it('known zero cost (a gift) is $0, not unknown', () => {
    const gift = lot('gift', 1, 0, '2025-12-25');
    const r = allocateRetirements([gift], [{ id: 'r', qty: 1, date: '2026-12-01', method: 'fifo' }]).get('r')!;
    expect(r.costRetiredCents).toBe(0);
    expect(r.unknownCostUnits).toBe(0);
  });

  it('earlier FIFO retirements draw first regardless of entry order', () => {
    const res = allocateRetirements(
      [A, B],
      [
        { id: 'late', qty: 1, date: '2026-12-10', method: 'fifo' },
        { id: 'early', qty: 5, date: '2026-12-01', method: 'fifo' },
      ],
    );
    expect(res.get('early')!.costRetiredCents).toBe(1500);
    expect(res.get('late')!.costRetiredCents).toBe(500);
  });

  it('surfaces units with no purchase behind them instead of hiding them', () => {
    const r = allocateRetirements([B], [{ id: 'r', qty: 5, date: '2026-12-01', method: 'fifo' }]).get('r')!;
    expect(r.allocation.at(-1)).toEqual({ acquisitionId: null, units: 2, unitCents: null });
  });
});
