/**
 * Consolidation (R13, "First sort" step 3). Read-only: it SUGGESTS, and
 * nothing changes until Amanda confirms a physical move (R08).
 *
 * What it surfaces, most useful first:
 *  1. The same item stored in more than one place.
 *  2. Related items (same packing group, color and category) spread across totes:
 *     like items together within a season, e.g. fall yellow sunflowers.
 *  3. Pieces sitting in staging that have a matching tote with room.
 *
 * For each, it suggests a home: the tote that already holds the most of
 * that group AND still has room. Full totes stay visible as sources but are
 * never suggested as a place to add to. If every tote holding the group is
 * full, it suggests another tote with room in the same packing group.
 * Amanda judges what actually fits.
 */
import type { HoldingRow, Location, Product } from '../data/model';

export interface Opportunity {
  /** Stable key for "leave as is"; includes where things are, so it returns if that changes. */
  key: string;
  kind: 'item' | 'group' | 'staged';
  productIds: string[];
  /** packing group, first color and category shared by the group. */
  packingGroupId: string | null;
  colorId: string | null;
  /** Category (v1.1); replaces the MVP's type. */
  categoryId: string | null;
  holdings: HoldingRow[];
  locationIds: string[];
  pieces: number;
  /** Suggested place to bring them together, if any tote has room. */
  home: { locationId: string; reason: 'most-here' | 'same-packing-group' } | null;
  /** Other totes with room that already hold some of these. */
  alsoRoom: string[];
}

const FULL = 5;

function movable(h: HoldingRow, loc: Location | undefined): boolean {
  if (!loc || loc.status !== 'active') return false;
  if (loc.kind !== 'tote' && loc.kind !== 'staging') return false;
  return h.status !== 'deployed';
}

function chooseHome(
  holdings: HoldingRow[],
  pg: string | null,
  locations: Map<string, Location>,
  allTotes: Location[],
  piecesByLocationPg: Map<string, Set<string>>,
): Pick<Opportunity, 'home' | 'alsoRoom'> {
  const byLoc = new Map<string, number>();
  for (const h of holdings) byLoc.set(h.locationId, (byLoc.get(h.locationId) ?? 0) + h.qty);
  const withRoom = [...byLoc.entries()]
    .map(([id, n]) => ({ loc: locations.get(id)!, n }))
    .filter(({ loc }) => loc.kind === 'tote' && (loc.fullness ?? 0) < FULL)
    .sort((a, b) => b.n - a.n || (a.loc.fullness ?? 2.5) - (b.loc.fullness ?? 2.5) || a.loc.code.localeCompare(b.loc.code));
  if (withRoom.length) {
    return { home: { locationId: withRoom[0]!.loc.id, reason: 'most-here' }, alsoRoom: withRoom.slice(1).map((x) => x.loc.id) };
  }
  if (pg) {
    const same = allTotes
      .filter((t) => (t.fullness ?? 0) < FULL && !byLoc.has(t.id) && (t.packingGroupId === pg || piecesByLocationPg.get(t.id)?.has(pg)))
      .sort((a, b) => (a.fullness ?? 2.5) - (b.fullness ?? 2.5) || a.code.localeCompare(b.code));
    if (same[0]) return { home: { locationId: same[0].id, reason: 'same-packing-group' }, alsoRoom: [] };
  }
  return { home: null, alsoRoom: [] };
}

export function findOpportunities(products: Product[], holdings: HoldingRow[], locationList: Location[]): Opportunity[] {
  const locations = new Map(locationList.map((l) => [l.id, l]));
  const productById = new Map(products.map((p) => [p.id, p]));
  const live = holdings.filter((h) => h.qty > 0 && movable(h, locations.get(h.locationId)) && productById.get(h.productId)?.status !== 'retired');
  const totes = locationList.filter((l) => l.kind === 'tote' && l.status === 'active');

  // Which packing groups each tote already holds (helps place a group whose totes are all full).
  const piecesByLocationPg = new Map<string, Set<string>>();
  for (const h of live) {
    const pg = productById.get(h.productId)?.packingGroupId;
    if (!pg) continue;
    const set = piecesByLocationPg.get(h.locationId) ?? new Set<string>();
    set.add(pg);
    piecesByLocationPg.set(h.locationId, set);
  }

  const out: Opportunity[] = [];
  const sig = (hs: HoldingRow[]) =>
    hs
      .map((h) => `${h.productId}@${h.locationId}`)
      .sort()
      .join('|');
  const pieces = (hs: HoldingRow[]) => hs.reduce((n, h) => n + h.qty, 0);
  const locs = (hs: HoldingRow[]) => [...new Set(hs.map((h) => h.locationId))];

  // 1. Same item, more than one place.
  const byProduct = new Map<string, HoldingRow[]>();
  for (const h of live) byProduct.set(h.productId, [...(byProduct.get(h.productId) ?? []), h]);
  const coveredByItem = new Set<string>();
  for (const [pid, hs] of byProduct) {
    if (locs(hs).length < 2) continue;
    const p = productById.get(pid)!;
    coveredByItem.add(pid);
    out.push({
      key: `item:${sig(hs)}`,
      kind: 'item',
      productIds: [pid],
      packingGroupId: p.packingGroupId,
      colorId: p.colors[0] ?? null,
      categoryId: p.categoryId ?? null,
      holdings: hs,
      locationIds: locs(hs),
      pieces: pieces(hs),
      ...chooseHome(hs, p.packingGroupId, locations, totes, piecesByLocationPg),
    });
  }

  // 2. Related items (packing group · color · category) spread across places.
  const byGroup = new Map<string, HoldingRow[]>();
  for (const h of live) {
    const p = productById.get(h.productId)!;
    if (!p.packingGroupId || !p.colors[0] || !p.categoryId) continue;
    const k = `${p.packingGroupId}|${p.colors[0]}|${p.categoryId}`;
    byGroup.set(k, [...(byGroup.get(k) ?? []), h]);
  }
  for (const [k, hs] of byGroup) {
    const pids = [...new Set(hs.map((h) => h.productId))];
    if (pids.length < 2 || locs(hs).length < 2) continue;
    const [pg, color, category] = k.split('|') as [string, string, string];
    out.push({
      key: `group:${sig(hs)}`,
      kind: 'group',
      productIds: pids,
      packingGroupId: pg,
      colorId: color,
      categoryId: category,
      holdings: hs,
      locationIds: locs(hs),
      pieces: pieces(hs),
      ...chooseHome(hs, pg, locations, totes, piecesByLocationPg),
    });
  }

  // 3. Staged pieces (not already covered above) that have a matching tote with room.
  for (const h of live) {
    if (locations.get(h.locationId)?.kind !== 'staging' || coveredByItem.has(h.productId)) continue;
    const p = productById.get(h.productId)!;
    const related = live.filter((x) => {
      if (x === h || locations.get(x.locationId)?.kind !== 'tote') return false;
      const q = productById.get(x.productId)!;
      return q.packingGroupId && q.packingGroupId === p.packingGroupId && q.colors[0] === p.colors[0];
    });
    const choice = chooseHome(related.length ? related : [], p.packingGroupId, locations, totes, piecesByLocationPg);
    if (!choice.home) continue;
    out.push({
      key: `staged:${h.productId}@${h.locationId}:${choice.home.locationId}`,
      kind: 'staged',
      productIds: [h.productId],
      packingGroupId: p.packingGroupId,
      colorId: p.colors[0] ?? null,
      categoryId: p.categoryId ?? null,
      holdings: [h],
      locationIds: [h.locationId],
      pieces: h.qty,
      ...choice,
    });
  }

  const rank = { item: 0, group: 1, staged: 2 } as const;
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || b.locationIds.length - a.locationIds.length || b.pieces - a.pieces);
}
