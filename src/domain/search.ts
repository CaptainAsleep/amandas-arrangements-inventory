/**
 * Find (R12, R14–R16, classification v1.1 §2–§3 and Amanda's answer 3).
 * Pure functions over the in-memory working set.
 *
 * - Free text searches names and notes only (plus tote codes, to find what's
 *   in a tote). Tags are chosen separately, so "gold" in a note never makes an
 *   item count as Gold, and choosing Gold never returns Rose Gold.
 * - Colors: chosen shades and whole families ("All Blues") combine with OR.
 *   Family membership is resolved now, so a shade Amanda adds to Blues later
 *   is included. Every other criterion combines with AND; several choices
 *   within one field combine with OR.
 * - All Seasons items appear in every season's results unless excluded.
 * - A value only counts where it applies: an ornament's style is ignored once
 *   the item is moved to another category.
 * - Each product is returned once, however many of its tags match.
 */
import type { HoldingRow, Location, Place, Product } from '../data/model';
import { CATEGORIES, ID, applicableKeys, idsOf, type ColorTerm } from './classification';
import type { Vocab } from './vocab';
import { countsAvailable } from './types';

export interface Filters {
  text: string;
  categories: string[];
  /** Exact shades. */
  colors: string[];
  /** Whole families ("All Blues"), kept separate from the shades chosen. */
  colorFamilies: string[];
  seasons: string[];
  /** Leave out items that only match a season by being All Seasons. */
  excludeAllSeasons: boolean;
  holidays: string[];
  packingGroups: string[];
  /** Location ids or place ids (a place matches every tote inside it). */
  locations: string[];
  /** One rating, or the two ends of an inclusive range (1–5). Unrated never matches. */
  fullness: number[];
  /** Category fields: field key → chosen term ids. */
  attrs: Record<string, string[]>;
  availableOnly: boolean;
  draftsOnly: boolean;
}

export const NO_FILTERS: Filters = {
  text: '',
  categories: [],
  colors: [],
  colorFamilies: [],
  seasons: [],
  excludeAllSeasons: false,
  holidays: [],
  packingGroups: [],
  locations: [],
  fullness: [],
  attrs: {},
  availableOnly: false,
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
    f.categories.length +
    f.colors.length +
    f.colorFamilies.length +
    f.seasons.length +
    f.holidays.length +
    f.packingGroups.length +
    f.locations.length +
    (f.fullness.length ? 1 : 0) +
    Object.values(f.attrs).reduce((n, v) => n + v.length, 0) +
    (f.text.trim() ? 1 : 0) +
    (f.excludeAllSeasons ? 1 : 0) +
    (f.availableOnly ? 1 : 0) +
    (f.draftsOnly ? 1 : 0)
  );
}

// ---------- colors ----------

/** The shades a color selection stands for (families resolved now). */
export function colorSet(f: Pick<Filters, 'colors' | 'colorFamilies'>, colors: ColorTerm[]): Set<string> {
  const out = new Set(f.colors);
  if (f.colorFamilies.length) {
    for (const c of colors) if ((c.families ?? []).some((fam) => f.colorFamilies.includes(fam))) out.add(c.id);
  }
  return out;
}

// ---------- matching ----------

/** Facets that can be counted: the fixed ones, plus "attr:<field key>". */
export type Facet = 'categories' | 'colors' | 'seasons' | 'holidays' | 'packingGroups' | 'locations' | 'fullness' | `attr:${string}`;

function locationIds(p: Product, ctx: SearchContext): string[] {
  const out = new Set<string>();
  for (const h of ctx.holdingsByProduct.get(p.id) ?? []) {
    out.add(h.locationId);
    // In an arrangement: also the tote or staging area the arrangement is in now (Dec 16).
    const l = ctx.locationById.get(h.locationId);
    const box = l?.kind === 'arrangement' && l.within?.kind === 'location' ? ctx.locationById.get(l.within.id) : undefined;
    if (box) out.add(box.id);
    // and every place above the tote, so "Storage unit" finds what's on its shelves
    let place = (box ?? l)?.placeId;
    const seen = new Set<string>();
    while (place && !seen.has(place)) {
      seen.add(place);
      out.add(place);
      place = ctx.placeById.get(place)?.parentId ?? null;
    }
  }
  return [...out];
}

/** Tapping a fullness rating: one rating, then a second makes a range, a third starts over. */
export function tapFullness(current: number[], n: number): number[] {
  if (!current.length) return [n];
  if (current.length === 1) return current[0] === n ? [] : [Math.min(current[0]!, n), Math.max(current[0]!, n)];
  return [n];
}

export const inFullnessRange = (f: number[], n: number): boolean => f.length > 0 && n >= Math.min(...f) && n <= Math.max(...f);

/** The fullness that counts for this product, or null (unrated, or not used by its category). */
export function fullnessOf(p: Product): number | null {
  const v = p.attrs?.fullness;
  return typeof v === 'number' && applicableKeys(p.categoryId, p.attrs ?? {}).has('fullness') ? v : null;
}

/** The values a product has for a facet; inapplicable category values are ignored. */
export function facetValues(p: Product, facet: Facet, ctx: SearchContext): string[] {
  switch (facet) {
    case 'categories':
      return p.categoryId ? [p.categoryId] : [];
    case 'colors':
      return p.colors;
    case 'seasons':
      return p.seasons;
    case 'holidays':
      return p.holidays;
    case 'packingGroups':
      return p.packingGroupId ? [p.packingGroupId] : [];
    case 'locations':
      return locationIds(p, ctx);
    case 'fullness': {
      const v = fullnessOf(p);
      return v === null ? [] : [String(v)];
    }
    default: {
      const key = facet.slice(5);
      const attrs = p.attrs ?? {};
      return applicableKeys(p.categoryId, attrs).has(key) ? idsOf(attrs[key]) : [];
    }
  }
}

/** Free text: the name and notes, and the codes of totes holding it. */
export function searchableText(p: Product, ctx: SearchContext): string {
  const where = (ctx.holdingsByProduct.get(p.id) ?? []).flatMap((h) => {
    const l = ctx.locationById.get(h.locationId);
    const box = l?.kind === 'arrangement' && l.within?.kind === 'location' ? ctx.locationById.get(l.within.id) : undefined;
    return [l, box].flatMap((x) => (x ? [x.code, x.kind === 'tote' ? `tote ${x.code}` : '', x.label] : []));
  });
  return [p.name, p.description, ...where].join(' ').toLowerCase();
}

function seasonMatch(p: Product, f: Filters): boolean {
  if (!f.seasons.length) return true;
  if (f.seasons.some((s) => p.seasons.includes(s))) return true;
  const asksForASeason = f.seasons.some((s) => s !== ID.allSeasons);
  return asksForASeason && !f.excludeAllSeasons && p.seasons.includes(ID.allSeasons);
}

function matchesExcept(p: Product, f: Filters, ctx: SearchContext, skip: Facet | null): boolean {
  if (p.status === 'retired') return false;
  if (f.availableOnly && p.availableQty <= 0) return false;
  if (f.draftsOnly && !ctx.isDraft(p)) return false;
  const any = (facet: Facet, chosen: string[]) =>
    facet === skip || !chosen.length || facetValues(p, facet, ctx).some((v) => chosen.includes(v));

  if (!any('categories', f.categories)) return false;
  if (skip !== 'colors' && (f.colors.length || f.colorFamilies.length)) {
    const want = colorSet(f, ctx.vocab.colors);
    if (!p.colors.some((c) => want.has(c))) return false;
  }
  if (skip !== 'seasons' && !seasonMatch(p, f)) return false;
  if (!any('holidays', f.holidays)) return false;
  if (!any('packingGroups', f.packingGroups)) return false;
  if (!any('locations', f.locations)) return false;
  if (skip !== 'fullness' && f.fullness.length) {
    const v = fullnessOf(p);
    if (v === null || v < Math.min(...f.fullness) || v > Math.max(...f.fullness)) return false;
  }
  for (const [key, chosen] of Object.entries(f.attrs)) if (!any(`attr:${key}`, chosen)) return false;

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
 * so choices that lead nowhere can be dimmed. Each product counts once per value.
 */
export function facetCounts(products: Product[], f: Filters, ctx: SearchContext, facet: Facet): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of products) {
    if (!matchesExcept(p, f, ctx, facet)) continue;
    for (const v of new Set(facetValues(p, facet, ctx))) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return counts;
}

// ---------- the two Find views (answer 3) ----------

export interface CategorySection {
  categoryId: string | null;
  products: Product[];
}

/**
 * Items view: matching products under their category headings, in the brief's
 * order, empty categories left out. Unclassified items come last, still visible.
 */
export function byCategory(products: Product[]): CategorySection[] {
  const groups = new Map<string | null, Product[]>();
  for (const p of products) {
    const k = CATEGORIES.some((c) => c.id === p.categoryId) ? p.categoryId : null;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  const order = (k: string | null) => (k === null ? CATEGORIES.length : CATEGORIES.findIndex((c) => c.id === k));
  return [...groups.entries()]
    .sort(([a], [b]) => order(a) - order(b))
    .map(([categoryId, list]) => ({ categoryId, products: [...list].sort((a, b) => a.name.localeCompare(b.name)) }));
}

export interface LocationSection {
  /** null: in inventory but not in any location yet. */
  location: Location | null;
  items: { product: Product; qty: number; available: number }[];
  /** Pieces of the matching items in this location. */
  pieces: number;
}

const KIND_ORDER: Record<string, number> = { tote: 0, staging: 1, arrangement: 2, client: 3 };

/**
 * By Tote view: where the matching products physically are. Only the matching
 * products' quantities in each place are shown, each holding once. Staging and
 * other non-tote places are included so nothing is hidden.
 */
export function byLocation(products: Product[], ctx: Pick<SearchContext, 'holdingsByProduct' | 'locationById'>): LocationSection[] {
  const sections = new Map<string | null, LocationSection>();
  for (const p of products) {
    const rows = ctx.holdingsByProduct.get(p.id) ?? [];
    const perLoc = new Map<string, { qty: number; available: number }>();
    for (const h of rows) {
      const cur = perLoc.get(h.locationId) ?? { qty: 0, available: 0 };
      cur.qty += h.qty;
      if (countsAvailable(h.locationId, h.status)) cur.available += h.qty;
      perLoc.set(h.locationId, cur);
    }
    if (!perLoc.size) {
      const s = sections.get(null) ?? { location: null, items: [], pieces: 0 };
      s.items.push({ product: p, qty: 0, available: 0 });
      sections.set(null, s);
      continue;
    }
    for (const [locId, q] of perLoc) {
      const loc = ctx.locationById.get(locId);
      if (!loc) continue;
      const s = sections.get(locId) ?? { location: loc, items: [], pieces: 0 };
      s.items.push({ product: p, ...q });
      s.pieces += q.qty;
      sections.set(locId, s);
    }
  }
  return [...sections.values()]
    .map((s) => ({ ...s, items: s.items.sort((a, b) => a.product.name.localeCompare(b.product.name)) }))
    .sort((a, b) => {
      if (!a.location) return 1;
      if (!b.location) return -1;
      const k = (KIND_ORDER[a.location.kind] ?? 9) - (KIND_ORDER[b.location.kind] ?? 9);
      return k || a.location.code.localeCompare(b.location.code, undefined, { numeric: true }) || a.location.label.localeCompare(b.location.label);
    });
}

// ---------- URL state (filters survive opening an item and coming back) ----------

export function filtersToParams(f: Filters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.text.trim()) p.set('q', f.text.trim());
  const lists: [string, string[]][] = [
    ['cat', f.categories],
    ['c', f.colors],
    ['cf', f.colorFamilies],
    ['s', f.seasons],
    ['h', f.holidays],
    ['pg', f.packingGroups],
    ['l', f.locations],
    ['full', f.fullness.map(String)],
  ];
  for (const [k, v] of lists) if (v.length) p.set(k, v.join(','));
  for (const [key, v] of Object.entries(f.attrs)) if (v.length) p.set(`a.${key}`, v.join(','));
  if (f.excludeAllSeasons) p.set('xas', '1');
  if (f.availableOnly) p.set('avail', '1');
  if (f.draftsOnly) p.set('draft', '1');
  return p;
}

export function paramsToFilters(p: URLSearchParams): Filters {
  const list = (k: string) => (p.get(k) ?? '').split(',').filter(Boolean);
  const attrs: Record<string, string[]> = {};
  for (const [k, v] of p.entries()) if (k.startsWith('a.') && v) attrs[k.slice(2)] = v.split(',').filter(Boolean);
  return {
    text: p.get('q') ?? '',
    categories: list('cat'),
    colors: list('c'),
    colorFamilies: list('cf'),
    seasons: list('s'),
    excludeAllSeasons: p.get('xas') === '1',
    holidays: list('h'),
    packingGroups: list('pg'),
    locations: list('l'),
    fullness: list('full')
      .map(Number)
      .filter((n) => n >= 1 && n <= 5),
    attrs,
    availableOnly: p.get('avail') === '1',
    draftsOnly: p.get('draft') === '1',
  };
}
