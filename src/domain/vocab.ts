import { CLASS_LIST_KEYS, ID, STARTER_COLORS, STARTER_LISTS, type ColorTerm, type ScopedTerm } from './classification';
/**
 * Editable word lists (Amanda's clarification 4). Every term has a stable id
 * so renaming is just editing `name`, and deactivating keeps history intact.
 * Stored as one document: settings/vocab.
 */

export interface Term {
  id: string;
  name: string;
  active: boolean;
}

export interface PackingGroup extends Term {
  /** When the group comes out of storage, in Amanda's words. */
  retrieve: string;
  /** When it goes back. */
  return: string;
  /** Tag combination that suggests this group (all listed tags must be present). */
  match: { seasons: string[]; holidays: string[] };
}

type ClassLists = { -readonly [K in keyof typeof STARTER_LISTS]: (typeof STARTER_LISTS)[K] };

/** settings/vocab. Schema 2 = classification v1.1. */
export interface Vocab extends ClassLists {
  colors: ColorTerm[];
  seasons: Term[];
  holidays: Term[];
  packingGroups: PackingGroup[];
}

export type VocabListKey = keyof Vocab;
export const VOCAB_SCHEMA = 2;

export function slug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const terms = (...names: string[]): Term[] => names.map((name) => ({ id: slug(name), name, active: true }));

const group = (name: string, retrieve: string, ret: string, seasons: string[], holidays: string[]): PackingGroup => ({
  id: slug(name),
  name,
  active: true,
  retrieve,
  return: ret,
  match: { seasons, holidays },
});

/** Seasons, holidays and packing groups as first seeded (MVP); kept as they are under v1.1. */
const STARTER_SEASONS = terms('Spring', 'Summer', 'Fall', 'Winter');
const ALL_SEASONS: Term = { id: ID.allSeasons, name: 'All Seasons', active: true };

/** Starting point only; Amanda edits all of it in Settings. Seeded once. */
export const STARTER_VOCAB: Vocab = {
  ...(structuredClone(STARTER_LISTS) as ClassLists),
  colors: structuredClone(STARTER_COLORS),
  seasons: [...STARTER_SEASONS, ALL_SEASONS],
  holidays: terms(
    'Christmas',
    'New Year',
    "Valentine's Day",
    "St. Patrick's Day",
    'Easter',
    "Mother's Day",
    'Fourth of July',
    'Halloween',
    'Thanksgiving',
  ),
  packingGroups: [
    group('Christmas only', 'Beginning of Christmas', 'After Christmas', [], ['christmas']),
    group('Christmas/Winter shared', 'Beginning of Christmas', 'Beginning of spring', ['winter'], ['christmas']),
    group('Winter only', 'After Christmas', 'Beginning of spring', ['winter'], []),
    group('Spring', 'Beginning of spring', 'Beginning of summer', ['spring'], []),
    group('Easter', 'Before Easter', 'After Easter', [], ['easter']),
    group('Summer', 'Beginning of summer', 'Beginning of fall', ['summer'], []),
    group('Fourth of July', 'Late June', 'After the Fourth', [], ['fourth-of-july']),
    group('Fall', 'Beginning of fall', 'Before Christmas', ['fall'], []),
    group('Halloween', 'Early October', 'After Halloween', [], ['halloween']),
    group('Thanksgiving', 'Early November', 'After Thanksgiving', [], ['thanksgiving']),
  ],
};

// ---------- upgrade from the MVP lists (schema 1) ----------

/** The MVP's starter terms, to tell untouched starters from Amanda's own additions. */
const MVP_STARTERS: Record<string, string[]> = {
  categories: ['Florals', 'Greenery', 'Wreaths & Garlands', 'Vessels', 'Ornaments', 'Ribbon', 'Accents', 'Lighting', 'Arrangements'],
  types: [
    'Stem',
    'Bush',
    'Bouquet',
    'Spray',
    'Pick',
    'Berries',
    'Branch',
    'Garland',
    'Wreath',
    'Swag',
    'Vase',
    'Urn',
    'Basket',
    'Bowl',
    'Ornament',
    'Ribbon',
    'Candle',
    'Figurine',
    'Filler',
  ],
  designRoles: ['Focal', 'Secondary', 'Filler', 'Background stem', 'Line', 'Accent', 'Trailing', 'Texture'],
  characteristics: [
    'Tall',
    'Short',
    'Long stem',
    'Flexible',
    'Wispy',
    'Full',
    'Trailing',
    'Metallic',
    'Glitter',
    'Frosted',
    'Matte',
    'Real touch',
    'Weighted',
    'Battery lit',
  ],
  colors: [
    'Red',
    'Burgundy',
    'Pink',
    'Blush',
    'Orange',
    'Rust',
    'Yellow',
    'Gold',
    'Green',
    'Sage',
    'Blue',
    'Purple',
    'Lavender',
    'White',
    'Ivory',
    'Brown',
    'Black',
    'Silver',
    'Copper',
  ],
};

export interface VocabUpgrade {
  vocab: Vocab;
  /** Terms Amanda added or renamed under the old lists, which can't be placed without asking her. */
  needsDecision: { list: string; name: string }[];
}

/**
 * Builds the v1.1 lists from a schema-1 settings/vocab document. Seasons,
 * holidays and packing groups are kept exactly as they are (All Seasons is
 * added). Untouched MVP starter terms are replaced by the v1.1 lists. Any term
 * Amanda added or renamed herself is reported rather than mapped by guesswork;
 * it is kept under `legacy` so nothing is lost. Products are not touched.
 */
export function upgradeVocab(old: Record<string, unknown>): VocabUpgrade {
  const needsDecision: { list: string; name: string }[] = [];
  const legacy: Record<string, Term[]> = {};
  for (const [list, names] of Object.entries(MVP_STARTERS)) {
    const terms = Array.isArray(old[list]) ? (old[list] as Term[]) : [];
    const own = terms.filter((t) => !(names.includes(t.name) && t.id === slug(t.name)));
    if (own.length) {
      legacy[list] = own;
      for (const t of own) needsDecision.push({ list, name: t.name });
    }
  }
  const keep = <K extends 'seasons' | 'holidays' | 'packingGroups'>(k: K): Vocab[K] =>
    (Array.isArray(old[k]) ? old[k] : STARTER_VOCAB[k]) as Vocab[K];
  const seasons = keep('seasons');
  const vocab: Vocab = {
    ...structuredClone(STARTER_VOCAB),
    seasons: seasons.some((s) => s.id === ID.allSeasons) ? seasons : [...seasons, ALL_SEASONS],
    holidays: keep('holidays'),
    packingGroups: keep('packingGroups'),
  };
  // A v1.1 list that already exists (an interrupted earlier upgrade) is kept as is. Lists the MVP also
  // had under the same name (Design Roles, Characteristics) were handled above: starters replaced,
  // Amanda's own terms kept under legacy.
  for (const k of CLASS_LIST_KEYS)
    if (!(k in MVP_STARTERS) && Array.isArray(old[k])) (vocab as unknown as Record<string, unknown>)[k] = old[k];
  if (Object.keys(legacy).length) (vocab as unknown as Record<string, unknown>).legacy = legacy;
  return { vocab, needsDecision };
}

/**
 * Starter terms added after the lists were first saved. Each joins its stored
 * list once: terms are never deleted, only turned off, so a list that has it
 * in any form (renamed or off) is left exactly as Amanda has it.
 */
const LATER_TERMS: { list: 'visualEffects'; term: Term }[] = [
  { list: 'visualEffects', term: { id: 'mix', name: 'Mix', active: true } }, // Michael, Dec 28
];

/** Merges a stored document over the starters so a list or term added later still appears. */
export function vocabFrom(stored: Record<string, unknown>): Vocab {
  const vocab = { ...STARTER_VOCAB, ...(stored as Partial<Vocab>) };
  for (const { list, term } of LATER_TERMS) {
    const has = vocab[list].some((t) => t.id === term.id || t.name.trim().toLowerCase() === term.name.toLowerCase());
    if (!has) vocab[list] = [...vocab[list], term];
  }
  return vocab;
}

export type { ColorTerm, ScopedTerm };

/**
 * Suggest a packing group from an item's season and holiday tags.
 * A group matches when ALL of its tags are on the item; the match with the
 * most tags wins (so Christmas + Winter picks "Christmas/Winter shared" over
 * "Christmas only"). Ties keep list order. Inactive groups are ignored.
 * Amanda can always override the suggestion.
 */
export function suggestPackingGroup(groups: PackingGroup[], tags: { seasons: string[]; holidays: string[] }): PackingGroup | null {
  const seasons = new Set(tags.seasons);
  const holidays = new Set(tags.holidays);
  let best: PackingGroup | null = null;
  let bestScore = 0;
  for (const g of groups) {
    if (!g.active) continue;
    const need = g.match.seasons.length + g.match.holidays.length;
    if (need === 0) continue;
    const ok = g.match.seasons.every((s) => seasons.has(s)) && g.match.holidays.every((h) => holidays.has(h));
    if (ok && need > bestScore) {
      best = g;
      bestScore = need;
    }
  }
  return best;
}

/** Add a term mid-entry (clarification 4). Returns the list and the term used. */
export function addTerm<T extends Term>(list: T[], name: string, extra?: Omit<T, keyof Term>): { list: T[]; term: T } {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('A term needs a name.');
  const existing = list.find((t) => t.name.toLowerCase() === trimmed.toLowerCase());
  if (existing) {
    const revived = { ...existing, active: true };
    return { list: list.map((t) => (t.id === existing.id ? revived : t)), term: revived };
  }
  let id = slug(trimmed) || 'term';
  const taken = new Set(list.map((t) => t.id));
  for (let n = 2; taken.has(id); n++) id = `${slug(trimmed)}-${n}`;
  const term = { ...(extra as object), id, name: trimmed, active: true } as T;
  return { list: [...list, term], term };
}

/**
 * Moves one term to another's position among the ACTIVE terms; hidden terms
 * keep their relative order after them. Order drives chips, filters and the
 * grouping order in Find.
 */
export function reorderTerms<T extends Term>(list: T[], fromId: string, toId: string): T[] {
  const active = list.filter((t) => t.active);
  const hidden = list.filter((t) => !t.active);
  const from = active.findIndex((t) => t.id === fromId);
  const to = active.findIndex((t) => t.id === toId);
  if (from < 0 || to < 0 || from === to) return list;
  const next = [...active];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return [...next, ...hidden];
}
