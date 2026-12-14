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

export interface Vocab {
  categories: Term[];
  types: Term[];
  designRoles: Term[];
  characteristics: Term[];
  colors: Term[];
  seasons: Term[];
  holidays: Term[];
  packingGroups: PackingGroup[];
}

export type VocabListKey = keyof Vocab;

export function slug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const terms = (...names: string[]): Term[] => names.map((name) => ({ id: slug(name), name, active: true }));

const group = (
  name: string,
  retrieve: string,
  ret: string,
  seasons: string[],
  holidays: string[],
): PackingGroup => ({ id: slug(name), name, active: true, retrieve, return: ret, match: { seasons, holidays } });

/** Starting point only; Amanda edits all of it in Settings. */
export const STARTER_VOCAB: Vocab = {
  categories: terms('Florals', 'Greenery', 'Wreaths & Garlands', 'Vessels', 'Ornaments', 'Ribbon', 'Accents', 'Lighting', 'Arrangements'),
  types: terms(
    'Stem', 'Bush', 'Bouquet', 'Spray', 'Pick', 'Berries', 'Branch', 'Garland', 'Wreath', 'Swag',
    'Vase', 'Urn', 'Basket', 'Bowl', 'Ornament', 'Ribbon', 'Candle', 'Figurine', 'Filler',
  ),
  designRoles: terms('Focal', 'Secondary', 'Filler', 'Background stem', 'Line', 'Accent', 'Trailing', 'Texture'),
  characteristics: terms(
    'Tall', 'Short', 'Long stem', 'Flexible', 'Wispy', 'Full', 'Trailing', 'Metallic', 'Glitter', 'Frosted',
    'Matte', 'Real touch', 'Weighted', 'Battery lit',
  ),
  colors: terms(
    'Red', 'Burgundy', 'Pink', 'Blush', 'Orange', 'Rust', 'Yellow', 'Gold', 'Green', 'Sage', 'Blue', 'Purple',
    'Lavender', 'White', 'Ivory', 'Brown', 'Black', 'Silver', 'Copper',
  ),
  seasons: terms('Spring', 'Summer', 'Fall', 'Winter'),
  holidays: terms(
    'Christmas', 'New Year', "Valentine's Day", "St. Patrick's Day", 'Easter', "Mother's Day", 'Fourth of July',
    'Halloween', 'Thanksgiving',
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

/**
 * Suggest a packing group from an item's season and holiday tags.
 * A group matches when ALL of its tags are on the item; the match with the
 * most tags wins (so Christmas + Winter picks "Christmas/Winter shared" over
 * "Christmas only"). Ties keep list order. Inactive groups are ignored.
 * Amanda can always override the suggestion.
 */
export function suggestPackingGroup(
  groups: PackingGroup[],
  tags: { seasons: string[]; holidays: string[] },
): PackingGroup | null {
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
