import { describe, expect, it } from 'vitest';
import {
  byCategory,
  byLocation,
  facetCounts,
  filterProducts,
  filtersToParams,
  NO_FILTERS,
  paramsToFilters,
  type SearchContext,
} from '../src/domain/search';
import { STARTER_VOCAB } from '../src/domain/vocab';
import type { HoldingRow, Location, Place, Product } from '../src/data/model';

const prod = (id: string, o: Partial<Product>): Product => ({
  id,
  name: id,
  description: '',
  kind: 'item',
  tracking: 'counted',
  categoryId: null,
  attrs: {},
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
const vocab = STARTER_VOCAB;
const fallSunflower = prod('Fall sunflower stem', {
  categoryId: 'florals',
  colors: ['yellow'],
  seasons: ['fall', 'summer'],
  packingGroupId: 'fall',
});
const yellowMum = prod('Yellow mum bush', { categoryId: 'florals', colors: ['yellow'], seasons: ['fall'], packingGroupId: 'fall' });
const springTulip = prod('Spring tulip', { categoryId: 'florals', colors: ['yellow'], seasons: ['spring'], packingGroupId: 'spring' });
const ornament = prod('Red-and-white ornament', {
  categoryId: 'ornaments',
  colors: ['bright-red', 'white'],
  holidays: ['christmas'],
  packingGroupId: 'christmas-only',
});
const retired = prod('Old wreath', { status: 'retired', colors: ['yellow'] });
const all = [fallSunflower, yellowMum, springTulip, ornament, retired];

const places: Place[] = [
  { id: 'unit', name: 'Storage unit', parentId: null, sort: 0 },
  { id: 'shelf', name: 'Shelf 2', parentId: 'unit', sort: 0 },
];
const loc = (id: string, code: string, placeId: string | null, kind: Location['kind'] = 'tote'): Location => ({
  id,
  kind,
  code,
  label: kind === 'staging' ? 'Sorting table' : '',
  description: '',
  placeId,
  packingGroupId: null,
  fullness: 5,
  status: 'active',
});
const locations = [loc('t1', '001', 'shelf'), loc('t2', '002', null), loc('st', 'sorting', null, 'staging')];
const h = (productId: string, locationId: string, qty: number, status: HoldingRow['status'] = 'available'): HoldingRow => ({
  id: `${productId}-${locationId}-${status}`,
  productId,
  locationId,
  status,
  qty,
});
const holdings = [
  h('Fall sunflower stem', 't1', 12),
  h('Fall sunflower stem', 't2', 6),
  h('Fall sunflower stem', 't2', 1, 'damaged'),
  h('Yellow mum bush', 't2', 10),
  h('Spring tulip', 'st', 4),
];

const ctxFor = (hs: HoldingRow[], extra: Partial<SearchContext> = {}): SearchContext => {
  const byProduct = new Map<string, HoldingRow[]>();
  for (const x of hs) byProduct.set(x.productId, [...(byProduct.get(x.productId) ?? []), x]);
  return {
    vocab,
    holdingsByProduct: byProduct,
    locationById: new Map(locations.map((l) => [l.id, l])),
    places,
    placeById: new Map(places.map((p) => [p.id, p])),
    isDraft: () => false,
    ...extra,
  };
};
const ctx = ctxFor(holdings);
const names = (ps: Product[]) => ps.map((p) => p.name).sort();

describe('acceptance step 4: search yellow, narrow to fall sunflowers', () => {
  it('yellow finds every yellow item, never retired ones', () => {
    expect(names(filterProducts(all, { ...NO_FILTERS, colors: ['yellow'] }, ctx))).toEqual([
      'Fall sunflower stem',
      'Spring tulip',
      'Yellow mum bush',
    ]);
  });
  it('fall + "sunflower" narrows to the sunflowers, which sit in both totes', () => {
    const r = filterProducts(all, { ...NO_FILTERS, text: 'sunflower', colors: ['yellow'], seasons: ['fall'] }, ctx);
    expect(names(r)).toEqual(['Fall sunflower stem']);
    expect([...new Set(ctx.holdingsByProduct.get(r[0]!.id)!.map((x) => x.locationId))]).toEqual(['t1', 't2']);
  });
});

describe('R16: additional seasons', () => {
  it('a fall sunflower tagged summer shows up for yellow, fall-yellow and summer-yellow', () => {
    for (const seasons of [[], ['fall'], ['summer']]) {
      expect(names(filterProducts(all, { ...NO_FILTERS, colors: ['yellow'], seasons }, ctx))).toContain('Fall sunflower stem');
    }
  });
});

describe('R15: more than one color', () => {
  it('a red-and-white ornament is found by either color, once', () => {
    expect(names(filterProducts(all, { ...NO_FILTERS, colors: ['bright-red'] }, ctx))).toEqual(['Red-and-white ornament']);
    expect(names(filterProducts(all, { ...NO_FILTERS, colors: ['white'] }, ctx))).toEqual(['Red-and-white ornament']);
    expect(filterProducts(all, { ...NO_FILTERS, colors: ['bright-red', 'white'] }, ctx)).toHaveLength(1);
  });
});

describe('text and location search (R14, v1.1 §2)', () => {
  it('free text searches names and notes, not tags', () => {
    expect(names(filterProducts(all, { ...NO_FILTERS, text: 'christmas' }, ctx))).toEqual([]);
    const noted = prod('Blue vase', { description: 'Gold trim at the rim' });
    expect(names(filterProducts([noted], { ...NO_FILTERS, text: 'gold trim' }, ctx))).toEqual(['Blue vase']);
  });
  it('finds what is in a tote by its number', () => {
    expect(names(filterProducts(all, { ...NO_FILTERS, text: 'tote 002' }, ctx))).toEqual(['Fall sunflower stem', 'Yellow mum bush']);
  });
  it('a place finds everything in totes on it, at any depth', () => {
    expect(names(filterProducts(all, { ...NO_FILTERS, locations: ['unit'] }, ctx))).toEqual(['Fall sunflower stem']);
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

describe('Find views (Amanda, answer 3)', () => {
  it('Items: one section per category in the brief’s order, unclassified last, empty ones left out', () => {
    const loose = prod('Unsorted pick', { colors: ['yellow'] });
    const s = byCategory([ornament, yellowMum, loose, fallSunflower]);
    expect(s.map((x) => x.categoryId)).toEqual(['florals', 'ornaments', null]);
    expect(s[0]!.products.map((p) => p.name)).toEqual(['Fall sunflower stem', 'Yellow mum bush']);
  });
  it('By Tote: matching quantities per place, each holding once, staging included', () => {
    const s = byLocation([fallSunflower, yellowMum, springTulip], ctx);
    expect(s.map((x) => x.location?.id)).toEqual(['t1', 't2', 'st']);
    const t2 = s[1]!;
    expect(t2.items.map((i) => [i.product.name, i.qty, i.available])).toEqual([
      ['Fall sunflower stem', 7, 6],
      ['Yellow mum bush', 10, 10],
    ]);
    expect(t2.pieces).toBe(17);
  });
  it('By Tote: an item with nothing placed stays findable', () => {
    const draft = prod('New draft', { ownedQty: 0, availableQty: 0 });
    const s = byLocation([draft], ctx);
    expect(s[0]!.location).toBeNull();
  });
});

describe('filters live in the address', () => {
  it('round-trip through URL parameters', () => {
    const f = {
      ...NO_FILTERS,
      text: 'gold',
      categories: ['vessels'],
      colors: ['gold', 'navy'],
      colorFamilies: ['blues'],
      seasons: ['spring'],
      excludeAllSeasons: true,
      fullness: [1, 2],
      attrs: { neckWidth: ['ideal'], embellishments: ['none'] },
      availableOnly: true,
    };
    expect(paramsToFilters(filtersToParams(f))).toEqual(f);
  });
});
