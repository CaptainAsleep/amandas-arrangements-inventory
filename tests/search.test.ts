import { describe, expect, it } from 'vitest';
import { facetCounts, filterProducts, filtersToParams, groupProducts, NO_FILTERS, paramsToFilters, type SearchContext } from '../src/domain/search';
import { STARTER_VOCAB } from '../src/domain/vocab';
import type { HoldingRow, Location, Place, Product } from '../src/data/model';

const prod = (id: string, o: Partial<Product>): Product => ({
  id,
  name: id,
  description: '',
  kind: 'item',
  tracking: 'counted',
  categoryId: null,
  typeIds: [],
  designRoles: [],
  characteristics: [],
  colors: [],
  seasons: [],
  holidays: [],
  packingGroupId: null,
  status: 'active',
  ownedQty: 1,
  availableQty: 1,
  ...o,
});

// Acceptance step 4 setup: an organized tote (sunflowers only) and a mixed tote (sunflowers + other yellow florals).
const vocab = {
  ...STARTER_VOCAB,
  types: [...STARTER_VOCAB.types, { id: 'sunflower', name: 'Sunflower', active: true }, { id: 'mum', name: 'Mum', active: true }],
};
const fallSunflower = prod('Fall sunflower', { typeIds: ['sunflower'], colors: ['yellow'], seasons: ['fall', 'summer'], packingGroupId: 'fall' });
const yellowMum = prod('Yellow mum', { typeIds: ['mum'], colors: ['yellow'], seasons: ['fall'], packingGroupId: 'fall' });
const springTulip = prod('Spring tulip', { typeIds: ['stem'], colors: ['yellow'], seasons: ['spring'], packingGroupId: 'spring' });
const ornament = prod('Red-and-white ornament', { typeIds: ['ornament'], colors: ['red', 'white'], holidays: ['christmas'], packingGroupId: 'christmas-only' });
const retired = prod('Old wreath', { status: 'retired', colors: ['yellow'] });
const all = [fallSunflower, yellowMum, springTulip, ornament, retired];

const places: Place[] = [
  { id: 'unit', name: 'Storage unit', parentId: null, sort: 0 },
  { id: 'shelf', name: 'Shelf 2', parentId: 'unit', sort: 0 },
];
const loc = (id: string, code: string, placeId: string | null): Location => ({ id, kind: 'tote', code, label: '', description: '', placeId, packingGroupId: null, fullness: 5, status: 'active' });
const locations = [loc('t1', '001', 'shelf'), loc('t2', '002', null)];
const h = (productId: string, locationId: string, qty: number): HoldingRow => ({ id: `${productId}-${locationId}`, productId, locationId, status: 'available', qty });
const holdings = [h('Fall sunflower', 't1', 12), h('Fall sunflower', 't2', 6), h('Yellow mum', 't2', 10), h('Spring tulip', 't1', 4)];

const ctx: SearchContext = {
  vocab,
  holdingsByProduct: new Map(['Fall sunflower', 'Yellow mum', 'Spring tulip'].map((id) => [id, holdings.filter((x) => x.productId === id)])),
  locationById: new Map(locations.map((l) => [l.id, l])),
  places,
  placeById: new Map(places.map((p) => [p.id, p])),
  isDraft: () => false,
};
const names = (ps: Product[]) => ps.map((p) => p.name).sort();

describe('acceptance step 4: search yellow, narrow to fall sunflowers', () => {
  it('yellow finds every yellow item, never retired ones', () => {
    expect(names(filterProducts(all, { ...NO_FILTERS, colors: ['yellow'] }, ctx))).toEqual(['Fall sunflower', 'Spring tulip', 'Yellow mum']);
  });
  it('fall + sunflower narrows to the sunflowers, which sit in both totes', () => {
    const r = filterProducts(all, { ...NO_FILTERS, colors: ['yellow'], seasons: ['fall'], types: ['sunflower'] }, ctx);
    expect(names(r)).toEqual(['Fall sunflower']);
    expect(ctx.holdingsByProduct.get(r[0]!.id)!.map((x) => x.locationId)).toEqual(['t1', 't2']);
  });
});

describe('R16: additional seasons', () => {
  it('a fall sunflower tagged summer shows up for yellow, fall-yellow and summer-yellow', () => {
    for (const seasons of [[], ['fall'], ['summer']]) {
      expect(names(filterProducts(all, { ...NO_FILTERS, colors: ['yellow'], seasons }, ctx))).toContain('Fall sunflower');
    }
  });
});

describe('R15: more than one color', () => {
  it('a red-and-white ornament is found by either color', () => {
    expect(names(filterProducts(all, { ...NO_FILTERS, colors: ['red'] }, ctx))).toEqual(['Red-and-white ornament']);
    expect(names(filterProducts(all, { ...NO_FILTERS, colors: ['white'] }, ctx))).toEqual(['Red-and-white ornament']);
  });
  it('appears under each of its colors, marked, but counts once', () => {
    const g = groupProducts([ornament], NO_FILTERS, vocab);
    expect(g[0]!.count).toBe(1);
    expect(g[0]!.colors.map((c) => c.colorId)).toEqual(['red', 'white']);
    expect(g[0]!.colors[0]!.types[0]!.items[0]!.alsoUnder).toEqual(['white']);
  });
  it('with a color filter on, only that color forms a group', () => {
    const g = groupProducts([ornament], { ...NO_FILTERS, colors: ['white'] }, vocab);
    expect(g[0]!.colors.map((c) => c.colorId)).toEqual(['white']);
  });
});

describe('R12 / clarification 1: packing group → color → type', () => {
  it('keeps fall yellow apart from spring yellow, and fall sunflowers together apart from other fall yellows', () => {
    const g = groupProducts([fallSunflower, yellowMum, springTulip], NO_FILTERS, vocab);
    expect(g.map((x) => x.packingGroupId)).toEqual(['spring', 'fall']); // starter list order
    const fall = g.find((x) => x.packingGroupId === 'fall')!;
    expect(fall.colors.map((c) => c.colorId)).toEqual(['yellow']);
    expect(fall.colors[0]!.types.map((t) => [t.typeId, t.items.map((i) => i.product.name)])).toEqual([
      ['sunflower', ['Fall sunflower']],
      ['mum', ['Yellow mum']],
    ]);
  });
});

describe('text and location search (R14)', () => {
  it('matches tag names, not just item names', () => {
    expect(names(filterProducts(all, { ...NO_FILTERS, text: 'christmas red' }, ctx))).toEqual(['Red-and-white ornament']);
  });
  it('finds what is in a tote by its number', () => {
    expect(names(filterProducts(all, { ...NO_FILTERS, text: 'tote 002' }, ctx))).toEqual(['Fall sunflower', 'Yellow mum']);
  });
  it('a place finds everything in totes on it, at any depth', () => {
    expect(names(filterProducts(all, { ...NO_FILTERS, locations: ['unit'] }, ctx))).toEqual(['Fall sunflower', 'Spring tulip']);
  });
});

describe('facet counts', () => {
  it('count each option against the other active filters', () => {
    const c = facetCounts(all, { ...NO_FILTERS, colors: ['yellow'] }, ctx, 'seasons');
    expect(c.get('fall')).toBe(2);
    expect(c.get('spring')).toBe(1);
    expect(c.get('summer')).toBe(1);
  });
});

describe('filters live in the address', () => {
  it('round-trip through URL parameters', () => {
    const f = { ...NO_FILTERS, text: 'gold', colors: ['yellow', 'gold'], seasons: ['fall'], availableOnly: true };
    expect(paramsToFilters(filtersToParams(f))).toEqual(f);
  });
});
