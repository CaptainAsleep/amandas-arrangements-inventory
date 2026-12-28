/**
 * "That's under Decorative Accessories" (Michael, Dec 28): what Amanda types
 * in one category may already have a home in another. Offered with one tap,
 * never applied, and she can always carry on where she is.
 */
import { CATEGORIES, STARTER_LISTS, categoryName, type CategoryId } from './classification';
import type { Term, Vocab } from './vocab';

/** Lists that say what a thing IS, each belonging to one category. */
const TYPE_LISTS = [
  { list: 'vesselTypes', field: 'vesselType', category: 'vessels' },
  { list: 'ornamentTypes', field: 'ornamentType', category: 'ornaments' },
  { list: 'accessoryTypes', field: 'accessoryType', category: 'decorative-accessories' },
] as const satisfies { list: keyof typeof STARTER_LISTS; field: string; category: CategoryId }[];

/** Fields where typing a kind of thing is likely (not, say, Embellishments, where a "Bow" is a detail). */
export const KIND_FIELDS = new Set<string>(['vesselType', 'pieceType', 'ornamentType', 'accessoryType', 'greeneryType', 'physicalForm', 'profile']);

export interface Elsewhere {
  categoryId: CategoryId;
  category: string;
  /** What it's called there: "Tree Topper", or the category itself. */
  name: string;
  /** The type to pick there; null when the match is the category's own name. */
  type: { field: string; id: string } | null;
}

/** Lower case, single spaces, each word singular: "Tree  Toppers" → "tree topper". */
const norm = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .join(' ');

const isStarter = (list: keyof typeof STARTER_LISTS, id: string) => (STARTER_LISTS[list] as Term[]).some((t) => t.id === id);

function kinds(vocab: Vocab) {
  return TYPE_LISTS.flatMap(({ list, field, category }) =>
    (vocab[list] as Term[])
      .filter((t) => t.active && t.id !== 'other')
      .map((t) => ({ text: norm(t.name), starter: isStarter(list, t.id), hit: { categoryId: category, category: categoryName(category), name: t.name, type: { field, id: t.id } } as Elsewhere })),
  );
}

/** One clear home outside `current`, or nothing. A word the current category has from the start is at home here. */
function pick(found: ReturnType<typeof kinds>, current: string | null): Elsewhere | null {
  if (found.some((k) => k.hit.categoryId === current && k.starter)) return null;
  const away = found.filter((k) => k.hit.categoryId !== current);
  // The same word added by hand in another category doesn't outrank where it belongs.
  const best = away.some((k) => k.starter) ? away.filter((k) => k.starter) : found.length === away.length ? away : [];
  return best.length === 1 ? best[0]!.hit : null;
}

/** For text typed into a type box: matches while she types ("tree top"), once only one home fits. */
export function typedElsewhere(text: string, current: string | null, vocab: Vocab, here: Term[] = []): Elsewhere | null {
  const q = norm(text);
  if (!q) return null;
  const all = kinds(vocab);
  const same = all.filter((k) => k.text === q);
  if (same.length) return pick(same, current);
  if (here.some((t) => norm(t.name) === q)) return null;
  const cat = CATEGORIES.find((c) => norm(c.name) === q);
  if (cat) return cat.id === current ? null : { categoryId: cat.id, category: cat.name, name: cat.name, type: null };
  if (q.length < 4 || here.some((t) => norm(t.name).startsWith(q))) return null;
  return pick(all.filter((k) => k.text.startsWith(q)), current);
}

/**
 * For an item's name: only a full, more-than-one-word kind ("Gold tree
 * topper"). Single words are too common in names ("Wreath with red bow").
 */
export function namedElsewhere(name: string, current: string | null, vocab: Vocab): Elsewhere | null {
  const q = ` ${norm(name)} `;
  return pick(kinds(vocab).filter((k) => k.text.includes(' ') && q.includes(` ${k.text} `)), current);
}
