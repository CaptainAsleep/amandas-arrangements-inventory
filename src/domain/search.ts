/**
 * Find (R12, R14, R15, R16). Pure functions over the in-memory working set.
 *
 * Filters: OR within a facet, AND across facets. "Yellow + Fall + Sunflower"
 * means yellow AND fall AND sunflower; "Yellow + Gold" means either color.
 *
 * Grouping follows Amanda's physical order: packing group → color → type.
 * An item with several colors appears under each of its colors (R15), marked
 * so it isn't read as two products. With a color filter on, only the chosen
 * colors form groups.
 */
import type { HoldingRow, Location, Place, Product } from '../data/model';
import type { Vocab } from './vocab';

export const FACETS = ['packingGroups', 'seasons', 'holidays', 'colors', 'types', 'categories', 'designRoles', 'characteristics', 'locations'] as const;
export type Facet = (typeof FACETS)[number];

export interface Filters {
  text: string;
  packingGroups: string[];
  seasons: string[];
  holidays: string[];
  colors: string[];
  types: string[];
  categories: string[];
  designRoles: string[];
  characteristics: string[];
  /** Location ids or place ids (a place matches every tote inside it). */
  locations: string[];
  availableOnly: boolean;
  arrangementsOnly: boolean;
  draftsOnly: boolean;
}

export const NO_FILTERS: Filters = {
  text: '',
  packingGroups: [],
  seasons: [],
  holidays: [],
  colors: [],
  types: [],
  categories: [],
  designRoles: [],
  characteristics: [],
  locations: [],
  availableOnly: false,
  arrangementsOnly: false,
  draftsOnly: false,
};

export interface SearchContext {
  vocab: Vocab;
  holdingsByProduct: Map<string, HoldingRow[]>;
  locationById: Map<string, Location>;
  places: Place[];
  placeById: Map<string, Place>;
  isDraft: (p: Product) => boolean;
}

export function activeFilterCount(f: Filters): number {
  return (
    FACETS.reduce((n, k) => n + f[k].length, 0) + (f.text.trim() ? 1 : 0) + (f.availableOnly ? 1 : 0) + (f.arrangementsOnly ? 1 : 0) + (f.draftsOnly ? 1 : 0)
  );
}

/** The values a product has for a facet. */
export function facetValues(p: Product, facet: Facet, ctx: SearchContext): string[] {
  switch (facet) {
    case 'packingGroups':
      return p.packingGroupId ? [p.packingGroupId] : [];
    case 'categories':
      return p.categoryId ? [p.categoryId] : [];
    case 'types':
      return p.typeIds;
    case 'locations': {
      const out = new Set<string>();
      for (const h of ctx.holdingsByProduct.get(p.id) ?? []) {
        out.add(h.locationId);
        // and every place above the tote, so "Storage unit" finds what's on its shelves
        let place = ctx.locationById.get(h.locationId)?.placeId;
        const seen = new Set<string>();
        while (place && !seen.has(place)) {
          seen.add(place);
          out.add(place);
          place = ctx.placeById.get(place)?.parentId ?? null;
        }
      }
      return [...out];
    }
    default:
      return p[facet];
  }
}

function termNames(ids: string[], list: { id: string; name: string }[]): string[] {
  return ids.map((id) => list.find((t) => t.id === id)?.name ?? id);
}

/** Everything a word in the search box can match. */
export function searchableText(p: Product, ctx: SearchContext): string {
  const v = ctx.vocab;
  const where = (ctx.holdingsByProduct.get(p.id) ?? []).flatMap((h) => {
    const l = ctx.locationById.get(h.locationId);
    return l ? [l.code, l.kind === 'tote' ? `tote ${l.code}` : '', l.label] : [];
  });
  return [
    p.name,
    p.description,
    ...termNames(p.colors, v.colors),
    ...termNames(p.typeIds, v.types),
    ...termNames(p.seasons, v.seasons),
    ...termNames(p.holidays, v.holidays),
    ...termNames(p.designRoles, v.designRoles),
    ...termNames(p.characteristics, v.characteristics),
    ...termNames(p.categoryId ? [p.categoryId] : [], v.categories),
    ...termNames(p.packingGroupId ? [p.packingGroupId] : [], v.packingGroups),
    p.kind === 'arrangement' ? 'arrangement' : '',
    ...where,
  ]
    .join(' ')
    .toLowerCase();
}

function matchesExcept(p: Product, f: Filters, ctx: SearchContext, skip: Facet | null): boolean {
  if (p.status === 'retired') return false;
  if (f.availableOnly && p.availableQty <= 0) return false;
  if (f.arrangementsOnly && p.kind !== 'arrangement') return false;
  if (f.draftsOnly && !ctx.isDraft(p)) return false;
  for (const facet of FACETS) {
    if (facet === skip || !f[facet].length) continue;
    const have = facetValues(p, facet, ctx);
    if (!f[facet].some((v) => have.includes(v))) return false;
  }
  const words = f.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const hay = searchableText(p, ctx);
    if (!words.every((w) => hay.includes(w))) return false;
  }
  return true;
}

export function filterProducts(products: Product[], f: Filters, ctx: SearchContext): Product[] {
  return products.filter((p) => matchesExcept(p, f, ctx, null));
}

/**
 * How many items each option would show, given every OTHER active filter,
 * so choices that lead nowhere can be dimmed.
 */
export function facetCounts(products: Product[], f: Filters, ctx: SearchContext, facet: Facet): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of products) {
    if (!matchesExcept(p, f, ctx, facet)) continue;
    for (const v of new Set(facetValues(p, facet, ctx))) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return counts;
}

// ---------- grouping ----------

export interface GroupItem {
  product: Product;
  /** Other colors this item also appears under (R15). */
  alsoUnder: string[];
}
export interface TypeGroup {
  typeId: string | null;
  items: GroupItem[];
}
export interface ColorGroup {
  colorId: string | null;
  types: TypeGroup[];
  count: number;
}
export interface PackGroup {
  packingGroupId: string | null;
  colors: ColorGroup[];
  /** Distinct items, not counting multi-color repeats. */
  count: number;
}

function orderOf(list: { id: string }[]): (id: string | null) => number {
  const idx = new Map(list.map((t, i) => [t.id, i]));
  return (id) => (id === null ? Number.MAX_SAFE_INTEGER : (idx.get(id) ?? Number.MAX_SAFE_INTEGER - 1));
}

export function groupProducts(products: Product[], f: Filters, vocab: Vocab): PackGroup[] {
  const packs = new Map<string | null, Product[]>();
  for (const p of products) {
    const key = p.packingGroupId;
    packs.set(key, [...(packs.get(key) ?? []), p]);
  }
  const packOrder = orderOf(vocab.packingGroups);
  const colorOrder = orderOf(vocab.colors);
  const typeOrder = orderOf(vocab.types);

  return [...packs.entries()]
    .sort(([a], [b]) => packOrder(a) - packOrder(b))
    .map(([packingGroupId, items]) => {
      const colors = new Map<string | null, GroupItem[]>();
      for (const p of items) {
        const own = p.colors.length ? p.colors : [null];
        const shown = f.colors.length ? own.filter((c) => c !== null && f.colors.includes(c)) : own;
        for (const c of shown.length ? shown : own) {
          const also = p.colors.filter((x) => x !== c);
          colors.set(c, [...(colors.get(c) ?? []), { product: p, alsoUnder: also }]);
        }
      }
      return {
        packingGroupId,
        count: items.length,
        colors: [...colors.entries()]
          .sort(([a], [b]) => colorOrder(a) - colorOrder(b))
          .map(([colorId, gis]) => {
            const types = new Map<string | null, GroupItem[]>();
            for (const gi of gis) {
              const own = gi.product.typeIds.length ? gi.product.typeIds : [null];
              const shown = f.types.length ? own.filter((t) => t !== null && f.types.includes(t)) : own;
              // An item sits under its first matching type only, so it isn't repeated within a color.
              const t = (shown.length ? shown : own)[0] ?? null;
              types.set(t, [...(types.get(t) ?? []), gi]);
            }
            return {
              colorId,
              count: gis.length,
              types: [...types.entries()]
                .sort(([a], [b]) => typeOrder(a) - typeOrder(b))
                .map(([typeId, list]) => ({ typeId, items: list.sort((x, y) => x.product.name.localeCompare(y.product.name)) })),
            };
          }),
      };
    });
}

// ---------- URL state ----------

const KEYS: Record<Facet, string> = {
  packingGroups: 'pg',
  seasons: 's',
  holidays: 'h',
  colors: 'c',
  types: 't',
  categories: 'cat',
  designRoles: 'r',
  characteristics: 'ch',
  locations: 'l',
};

export function filtersToParams(f: Filters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.text.trim()) p.set('q', f.text.trim());
  for (const k of FACETS) if (f[k].length) p.set(KEYS[k], f[k].join(','));
  if (f.availableOnly) p.set('avail', '1');
  if (f.arrangementsOnly) p.set('arr', '1');
  if (f.draftsOnly) p.set('draft', '1');
  return p;
}

export function paramsToFilters(p: URLSearchParams): Filters {
  const f: Filters = { ...NO_FILTERS, text: p.get('q') ?? '' };
  for (const k of FACETS) {
    const v = p.get(KEYS[k]);
    f[k] = v ? v.split(',').filter(Boolean) : [];
  }
  f.availableOnly = p.get('avail') === '1';
  f.arrangementsOnly = p.get('arr') === '1';
  f.draftsOnly = p.get('draft') === '1';
  return f;
}
