/**
 * Shapes of the documents the screens read, plus small pure helpers
 * (unit-tested in tests/model.test.ts).
 */
import type { StoredPhoto } from '../media/queue';
import type { Status } from '../domain/types';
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
  kind: 'tote' | 'staging' | 'client' | 'test';
  /** Totes: "001". Staging: empty. */
  code: string;
  label: string;
  description: string;
  placeId: string | null;
  packingGroupId: string | null;
  /** null: not assessed yet (set when the first pieces go into an Empty tote). */
  fullness: Fullness | null;
  photo?: StoredPhoto;
  photoConfirmedAt?: string | null;
  /** Fullness when the photo was taken or last confirmed. */
  photoFullness?: Fullness | null;
  changesSincePhoto?: number;
  status: 'active' | 'retired';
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
export function nextToteCode(locations: Pick<Location, 'kind' | 'code'>[]): string {
  const max = locations
    .filter((l) => l.kind === 'tote')
    .map((l) => Number.parseInt(l.code, 10))
    .filter(Number.isFinite)
    .reduce((m, n) => Math.max(m, n), 0);
  return String(max + 1).padStart(3, '0');
}

export function locationName(l: Pick<Location, 'kind' | 'code' | 'label'>): string {
  if (l.kind === 'tote') return l.label ? `Tote ${l.code} · ${l.label}` : `Tote ${l.code}`;
  return l.label || 'Unnamed';
}

export const PHOTO_REMINDER_CHANGES = 5;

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
