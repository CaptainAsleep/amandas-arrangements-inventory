/**
 * Shapes of the documents the screens read, plus small pure helpers
 * (unit-tested in tests/model.test.ts).
 */
import type { StoredPhoto } from '../media/queue';
import type { Acquisition, AcquisitionSource, Status } from '../domain/types';
import type { ArrangementWithin } from '../domain/stock';
import type { Vocab, VocabListKey } from '../domain/vocab';
import { ALL_FIELDS, type Attrs } from '../domain/classification';

export const FULLNESS = ['Empty', 'Quarter', 'Half', 'Three-quarters', 'Nearly full', 'Full'] as const;
export type Fullness = 0 | 1 | 2 | 3 | 4 | 5;

/**
 * A tote's fullness in words. A tote holding pieces is never shown as Empty
 * (Amanda, Dec 15): if it was never reassessed it reads "Fullness not set".
 * Fullness is Amanda's own judgment; it is never worked out from counts.
 */
export function fullnessLabel(fullness: Fullness | null | undefined, pieces = 0): string {
  if (fullness === null || fullness === undefined || (fullness === 0 && pieces > 0)) return 'Fullness not set';
  return FULLNESS[fullness];
}
export const FULL: Fullness = 5;

export interface Place {
  id: string;
  name: string;
  parentId: string | null;
  sort: number;
}

export interface Location {
  id: string;
  kind: 'tote' | 'staging' | 'client' | 'test' | 'arrangement';
  /** Totes: "001". Staging: empty. */
  code: string;
  label: string;
  description: string;
  placeId: string | null;
  packingGroupId: string | null;
  /** null: not assessed yet (set when the first pieces go into an Empty tote). */
  fullness: Fullness | null;
  photo?: StoredPhoto;
  /** Earlier photos. For a tote these are its layers as it filled; `removed` ones are no longer shown. */
  replacedPhotos?: (StoredPhoto & { replacedAt?: string; removed?: boolean })[];
  photoConfirmedAt?: string | null;
  /** Fullness when the photo was taken or last confirmed. */
  photoFullness?: Fullness | null;
  changesSincePhoto?: number;
  status: 'active' | 'retired';
  // ----- arrangements only (kind 'arrangement'; label = name, description = notes) -----
  /** Where the arrangement itself is: on display at home, or in a tote or staging area. */
  within?: ArrangementWithin | null;
  seasons?: string[];
  /** A finished arrangement can take weeks to catalog. Never blocks a receipt or a move. */
  catalog?: 'partial' | 'complete';
}

export interface ProductValue {
  /** Cents; null when unknown. */
  cents: number | null;
  basis: 'receipt' | 'estimate' | 'unknown';
}

export interface Product {
  id: string;
  name: string;
  description: string;
  kind: 'item' | 'arrangement';
  tracking: 'counted' | 'unique';
  /** One of the nine v1.1 categories, or null while unclassified. */
  categoryId: string | null;
  /** Category fields (classification v1.1 §4), keyed by field. Values that no longer apply are kept, hidden. */
  attrs: Attrs;
  colors: string[];
  seasons: string[];
  holidays: string[];
  packingGroupId: string | null;
  status: 'draft' | 'active' | 'retired';
  ownedQty: number;
  availableQty: number;
  photo?: StoredPhoto;
  value?: ProductValue | null;
  condition?: string;
}

export interface HoldingRow {
  id: string;
  productId: string;
  locationId: string;
  status: Status;
  qty: number;
}

export interface Reserve {
  id: string;
  name: string;
  notes: string;
  /** Where it is: a tote/staging location or a storage place. */
  where: { kind: 'location' | 'place'; id: string } | null;
  photos?: StoredPhoto[];
}

// ---------- places ----------

/** "Storage unit › Back wall › Shelf 2" */
export function placePath(places: Map<string, Place>, id: string | null | undefined): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  let cur = id ? places.get(id) : undefined;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    parts.unshift(cur.name);
    cur = cur.parentId ? places.get(cur.parentId) : undefined;
  }
  return parts.join(' › ');
}

/** Ids of a place and everything beneath it (to stop a place moving under itself). */
export function placeDescendants(places: Place[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of places) if (p.parentId && out.has(p.parentId) && !out.has(p.id)) (out.add(p.id), (grew = true));
  }
  return out;
}

// ---------- totes ----------

/** Next sequential tote number: "001", "002", … (Amanda, answer 5). */
export function nextToteCode(locations: (Pick<Location, 'kind' | 'code'> & { id?: string })[]): string {
  // A renamed tote keeps its record id (tote-002 renamed CW01, Dec 20), so
  // numbers already used by ids count too: the next tote must never reuse one.
  const max = locations
    .filter((l) => l.kind === 'tote')
    .flatMap((l) => [Number.parseInt(l.code, 10), Number.parseInt(/^tote-(\d+)$/.exec(l.id ?? '')?.[1] ?? '', 10)])
    .filter(Number.isFinite)
    .reduce((m, n) => Math.max(m, n), 0);
  return String(max + 1).padStart(3, '0');
}

/**
 * A tote's name can be her own code instead of the next number (Michael,
 * Dec 20: "CW01", not "002"). Letters, digits and dashes, upper-cased, up to
 * 12 characters. It is the tote's address (/totes/CW01), so it must be unique.
 */
export function normalizeToteCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/^TOTE\s+/, '').replace(/\s+/g, '-');
}

export function toteCodeProblem(code: string, locations: (Pick<Location, 'id' | 'kind' | 'code'> & { status?: Location['status'] })[], selfId: string): string | null {
  if (!code) return 'Give the tote a name or number.';
  if (code.length > 12) return 'Keep it to 12 characters or fewer.';
  if (!/^[A-Z0-9][A-Z0-9-]*$/.test(code)) return 'Use letters, numbers and dashes only.';
  if (locations.some((l) => l.kind === 'tote' && l.status !== 'retired' && l.id !== selfId && l.code.toUpperCase() === code)) return `There’s already a Tote ${code}.`;
  return null;
}

/** A tote's photos, newest first: the current one, then each layer before it. */
export function totePhotos(l: Pick<Location, 'photo' | 'replacedPhotos'>): StoredPhoto[] {
  const byId = new Map<string, StoredPhoto>();
  for (const p of l.replacedPhotos ?? []) if (!p.removed) byId.set(p.id, p);
  if (l.photo) byId.delete(l.photo.id);
  const earlier = [...byId.values()].sort((a, b) => b.takenAt.localeCompare(a.takenAt));
  return l.photo ? [l.photo, ...earlier] : earlier;
}

/** Everything recorded in a tote, which has to go somewhere before the tote can be deleted. */
export function toteContents(toteId: string, holdings: HoldingRow[], locations: Location[], reserves: Reserve[]) {
  const inside = holdings.filter((h) => h.locationId === toteId && h.qty > 0);
  return {
    holdings: inside,
    pieces: inside.reduce((n, h) => n + h.qty, 0),
    arrangements: locations.filter((l) => l.kind === 'arrangement' && l.status === 'active' && l.within?.kind === 'location' && l.within.id === toteId),
    reserves: reserves.filter((r) => r.where?.kind === 'location' && r.where.id === toteId),
  };
}

/**
 * Purchase history lines. Pieces entered by hand in separate steps, with
 * nothing to tell them apart (same source, price and date), read as one
 * purchase (Michael, Dec 29). Receipt purchases stay one line each. The
 * records underneath are untouched; `ids` says which ones a line stands for.
 */
export function purchaseLines(lots: Acquisition[]): { lot: Acquisition; ids: string[] }[] {
  const lines = new Map<string, { lot: Acquisition; ids: string[] }>();
  for (const l of [...lots].sort((a, b) => (a.acquiredOn ?? '').localeCompare(b.acquiredOn ?? '') || a.seq - b.seq)) {
    const byHand = l.source !== 'receipt' && !l.receiptId;
    const key = byHand ? JSON.stringify([l.source, l.cost.state, l.cost.unitCents ?? null, l.acquiredOn ?? null, l.retailer ?? null]) : l.id;
    const line = lines.get(key);
    if (!line) lines.set(key, { lot: { ...l }, ids: [l.id] });
    else {
      line.lot.units += l.units;
      line.ids.push(l.id);
    }
  }
  return [...lines.values()];
}

const SOURCE_WORDS: Record<AcquisitionSource, string> = {
  receipt: 'from receipts',
  unknown: 'source not set',
  oldStock: 'old stock',
  gift: 'gifts',
  yardSale: 'yard sale or thrift',
  handmade: 'handmade',
};

/** "10 from receipts at $2.49 each" · "3 gifts". Purchase lots summed by source and price. */
export function provenanceLines(lots: Pick<Acquisition, 'units' | 'source' | 'cost'>[]): string[] {
  const groups = new Map<string, { n: number; source: AcquisitionSource; cents: number | null }>();
  for (const l of lots) {
    if (l.units <= 0) continue;
    const cents = l.cost.state === 'documented' ? (l.cost.unitCents ?? null) : l.cost.state === 'zero' ? 0 : null;
    const key = `${l.source}|${cents}`;
    const g = groups.get(key) ?? { n: 0, source: l.source, cents };
    g.n += l.units;
    groups.set(key, g);
  }
  return [...groups.values()]
    .sort((a, b) => b.n - a.n)
    .map((g) => `${g.n} ${SOURCE_WORDS[g.source]}${g.cents === null ? '' : g.cents === 0 ? ', no cost' : ` at $${(g.cents / 100).toFixed(2)} each`}`);
}

export function locationName(l: Pick<Location, 'kind' | 'code' | 'label'>): string {
  if (l.kind === 'arrangement') return l.label || 'Unnamed arrangement';
  if (l.kind === 'tote') return l.label ? `Tote ${l.code} · ${l.label}` : `Tote ${l.code}`;
  return l.label || 'Unnamed';
}

export const PHOTO_REMINDER_CHANGES = 5;

const FRESH_PHOTO_MS = 6 * 60 * 60 * 1000;

/**
 * The photo was just taken (or confirmed) and nothing has gone in or out
 * since. Setting the fullness now describes what the photo already shows, so
 * it isn't a reason to ask for another one (Michael, Dec 28).
 */
export function photoIsFresh(l: Pick<Location, 'photo' | 'photoConfirmedAt' | 'changesSincePhoto'>, now = Date.now()): boolean {
  if (!l.photo || (l.changesSincePhoto ?? 0) > 0) return false;
  const seen = Math.max(Date.parse(l.photo.takenAt) || 0, Date.parse(l.photoConfirmedAt ?? '') || 0);
  return now - seen < FRESH_PHOTO_MS;
}

/**
 * R11a: when Amanda closes a tote, suggest refreshing its photo after a
 * substantial change since the last photo or confirmation: fullness moved a
 * step or more (e.g. full → three-quarters), or several smaller changes
 * accumulated. She can retake, confirm "still represents contents", or dismiss.
 */
export function photoReminderReason(l: Pick<Location, 'photo' | 'fullness' | 'photoFullness' | 'changesSincePhoto'>): string | null {
  if (!l.photo) return 'This tote has no photo yet.';
  const before = l.photoFullness;
  if (before !== null && before !== undefined && l.fullness !== null && Math.abs(l.fullness - before) >= 1) {
    return `It was ${FULLNESS[before].toLowerCase()} in the photo and is ${FULLNESS[l.fullness].toLowerCase()} now.`;
  }
  const n = l.changesSincePhoto ?? 0;
  if (n >= PHOTO_REMINDER_CHANGES) return `${n} changes since the photo was taken.`;
  return null;
}

// ---------- products ----------

/** R05: a product is complete once it has these; until then it shows as a draft. */
/**
 * Classification v1.1 §2: a complete entry has a name, category, reference
 * photo, color and seasonal association (quantity and location come from
 * stock). Category fields are never required.
 */
export function missingForComplete(p: Pick<Product, 'photo' | 'name' | 'categoryId' | 'colors' | 'seasons' | 'holidays'>): string[] {
  const missing: string[] = [];
  if (!p.name.trim()) missing.push('name');
  if (!p.categoryId) missing.push('category');
  if (!p.photo) missing.push('photo');
  if (!p.colors.length) missing.push('color');
  if (!p.seasons.length && !p.holidays.length) missing.push('season or holiday');
  return missing;
}

// ---------- vocabulary merge ----------

/** Which product (and tote) field holds terms from each list; category lists live under attrs. */
export function vocabField(key: VocabListKey): { field: string; single: boolean }[] {
  switch (key) {
    case 'colors':
    case 'seasons':
    case 'holidays':
      return [{ field: key, single: false }];
    case 'packingGroups':
      return [{ field: 'packingGroupId', single: true }];
    default:
      // Every field drawing on this list (Height on vessels and arrangements, etc.).
      return ALL_FIELDS.filter((f) => f.list === key).map((f) => ({ field: `attrs.${f.key}`, single: f.kind === 'one' }));
  }
}

function getPath(record: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), record);
}

/**
 * Returns the field update needed to merge term `from` into `to` on one
 * record, or null when the record doesn't use `from`. Duplicates collapse.
 */
export function mergedFieldValue(
  record: Record<string, unknown>,
  key: VocabListKey,
  from: string,
  to: string,
): { field: string; value: unknown }[] {
  const out: { field: string; value: unknown }[] = [];
  for (const { field, single } of vocabField(key)) {
    const cur = getPath(record, field);
    if (single) {
      if (cur === from) out.push({ field, value: to });
      continue;
    }
    if (!Array.isArray(cur) || !cur.includes(from)) continue;
    const next: string[] = [];
    for (const v of cur as string[]) {
      const id = v === from ? to : v;
      if (!next.includes(id)) next.push(id);
    }
    out.push({ field, value: next });
  }
  return out;
}

export function termName(vocab: Vocab, key: VocabListKey, id: string | null | undefined): string {
  if (!id) return '';
  return (vocab[key] as { id: string; name: string }[]).find((t) => t.id === id)?.name ?? id;
}

// ---------- arrangements ----------

export const CATALOG_LABELS = { partial: 'Partially cataloged', complete: 'Fully cataloged' } as const;

/** The page for any location: a tote, staging area or arrangement. */
export function locationLink(l: Pick<Location, 'id' | 'kind' | 'code'>): string {
  if (l.kind === 'tote') return `/totes/${l.code}`;
  if (l.kind === 'arrangement') return `/arrangements/${l.id}`;
  return `/staging/${l.id}`;
}

/** The tote or staging area an arrangement sits in; null when it's at home or unknown. */
export function arrangementContainer(l: Pick<Location, 'within'>, locationById: Map<string, Location>): Location | null {
  return l.within?.kind === 'location' ? (locationById.get(l.within.id) ?? null) : null;
}

/** "On display at home" · "In Tote 012" · "Where not set". */
export function arrangementWhere(l: Pick<Location, 'within'>, locationById: Map<string, Location>): string {
  if (l.within?.kind === 'home') return 'On display at home';
  const c = arrangementContainer(l, locationById);
  return c ? `In ${locationName(c)}` : 'Where not set';
}

/**
 * Where to physically find pieces held at a location, in words. For an
 * arrangement: "In Christmas Centerpiece · on display at home" or
 * "In Winter Urn · Tote 012 · Storage unit › Shelf 2". Moving the arrangement
 * changes this without touching its pieces.
 */
export function wherePieces(locationId: string, locationById: Map<string, Location>, places: Map<string, Place>): { name: string; detail: string } {
  const l = locationById.get(locationId);
  if (!l) return { name: 'Unknown place', detail: '' };
  if (l.kind === 'arrangement') {
    const c = arrangementContainer(l, locationById);
    const detail =
      l.within?.kind === 'home'
        ? 'Arrangement · on display at home'
        : c
          ? ['Arrangement', locationName(c), c.kind === 'tote' ? placePath(places, c.placeId) : ''].filter(Boolean).join(' · ')
          : 'Arrangement';
    return { name: `In ${locationName(l)}`, detail };
  }
  if (l.kind === 'tote') return { name: locationName(l), detail: placePath(places, l.placeId) || 'Place not set' };
  return { name: locationName(l), detail: l.kind === 'staging' ? 'Place' : '' };
}

export interface ArrangementSummary {
  pieces: number;
  kinds: number;
  /** Color ids represented by its cataloged pieces, most pieces first. */
  colors: string[];
}

export function summarizeArrangement(id: string, holdings: HoldingRow[], productById: Map<string, Product>): ArrangementSummary {
  const here = holdings.filter((h) => h.locationId === id && h.qty > 0);
  const colorCount = new Map<string, number>();
  for (const h of here) for (const c of productById.get(h.productId)?.colors ?? []) colorCount.set(c, (colorCount.get(c) ?? 0) + h.qty);
  return {
    pieces: here.reduce((n, h) => n + h.qty, 0),
    kinds: new Set(here.map((h) => h.productId)).size,
    colors: [...colorCount.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c),
  };
}
