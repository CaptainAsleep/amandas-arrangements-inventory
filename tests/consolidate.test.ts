import { describe, expect, it } from 'vitest';
import { findOpportunities } from '../src/domain/consolidate';
import type { HoldingRow, Location, Product } from '../src/data/model';

const prod = (id: string, o: Partial<Product>): Product => ({
  id, name: id, description: '', kind: 'item', tracking: 'counted', categoryId: null, typeIds: [], designRoles: [], characteristics: [],
  colors: [], seasons: [], holidays: [], packingGroupId: null, status: 'active', ownedQty: 0, availableQty: 0, ...o,
});
const tote = (code: string, fullness: number, pg: string | null = null): Location => ({
  id: `t${code}`, kind: 'tote', code, label: '', description: '', placeId: null, packingGroupId: pg, fullness: fullness as Location['fullness'], status: 'active',
});
const staging: Location = { id: 'table', kind: 'staging', code: '', label: 'Sorting table', description: '', placeId: null, packingGroupId: null, fullness: 0, status: 'active' };
const h = (productId: string, locationId: string, qty: number, status: HoldingRow['status'] = 'available'): HoldingRow => ({ id: `${productId}-${locationId}-${status}`, productId, locationId, status, qty });

// The requirements' example: a FULL tote holds half sunflowers and half other yellow florals;
// more sunflowers turn up elsewhere.
const sunflower = prod('sunflower', { packingGroupId: 'fall', colors: ['yellow'], typeIds: ['sunflower'] });
const sunflower2 = prod('sunflower-short', { packingGroupId: 'fall', colors: ['yellow'], typeIds: ['sunflower'] });
const mum = prod('mum', { packingGroupId: 'fall', colors: ['yellow'], typeIds: ['mum'] });
const full = tote('002', 5, 'fall');
const roomy = tote('001', 3, 'fall');
const spare = tote('007', 1, 'fall');

describe('R13 consolidation, using the requirements’ example', () => {
  it('shows the sunflowers together and suggests the tote with room, never the full one', () => {
    const ops = findOpportunities([sunflower, mum], [h('sunflower', 't002', 12), h('mum', 't002', 12), h('sunflower', 't001', 8)], [full, roomy]);
    const item = ops.find((o) => o.kind === 'item')!;
    expect(item.productIds).toEqual(['sunflower']);
    expect(item.locationIds.sort()).toEqual(['t001', 't002']); // the full tote stays visible as a source
    expect(item.home).toEqual({ locationId: 't001', reason: 'most-here' }); // fewer here, but 002 is full
  });

  it('when every tote holding the group is full, suggests another tote with room in the same packing group', () => {
    const fullToo = tote('003', 5, 'fall');
    const ops = findOpportunities([sunflower], [h('sunflower', 't002', 12), h('sunflower', 't003', 4)], [full, fullToo, spare]);
    expect(ops[0]!.home).toEqual({ locationId: 't007', reason: 'same-packing-group' });
  });

  it('suggests nothing rather than a full tote', () => {
    const fullToo = tote('003', 5, 'fall');
    const ops = findOpportunities([sunflower], [h('sunflower', 't002', 12), h('sunflower', 't003', 4)], [full, fullToo]);
    expect(ops[0]!.home).toBeNull();
  });

  it('groups related items (same packing group, color and type) stored apart, but not different types', () => {
    const ops = findOpportunities([sunflower, sunflower2, mum], [h('sunflower', 't001', 8), h('sunflower-short', 't007', 6), h('mum', 't002', 12)], [full, roomy, spare]);
    const groups = ops.filter((o) => o.kind === 'group');
    expect(groups).toHaveLength(1);
    expect(groups[0]!.productIds.sort()).toEqual(['sunflower', 'sunflower-short']);
    expect(groups[0]!.home?.locationId).toBe('t001'); // holds the most
  });

  it('keeps fall yellow apart from spring yellow', () => {
    const spring = prod('tulip', { packingGroupId: 'spring', colors: ['yellow'], typeIds: ['sunflower'] });
    const ops = findOpportunities([sunflower, spring], [h('sunflower', 't001', 8), h('tulip', 't007', 6)], [roomy, spare]);
    expect(ops.filter((o) => o.kind === 'group')).toHaveLength(0);
  });

  it('offers a home for staged pieces when a matching tote has room', () => {
    const ops = findOpportunities([sunflower2, sunflower], [h('sunflower-short', 'table', 5), h('sunflower', 't001', 8)], [roomy, staging]);
    const staged = ops.find((o) => o.kind === 'staged')!;
    expect(staged.home?.locationId).toBe('t001');
  });

  it('ignores deployed pieces and a single location', () => {
    const ops = findOpportunities([sunflower], [h('sunflower', 't001', 8), h('sunflower', 't002', 3, 'deployed')], [roomy, full]);
    expect(ops).toHaveLength(0);
  });

  it('a key changes when locations change, so a dismissed suggestion comes back if things move', () => {
    const a = findOpportunities([sunflower], [h('sunflower', 't001', 8), h('sunflower', 't002', 3)], [roomy, full])[0]!.key;
    const b = findOpportunities([sunflower], [h('sunflower', 't001', 8), h('sunflower', 't007', 3)], [roomy, full, spare])[0]!.key;
    expect(a).not.toBe(b);
  });
});
