import { describe, expect, it } from 'vitest';
import { STARTER_VOCAB, addTerm, reorderTerms, slug, suggestPackingGroup, vocabFrom } from '../src/domain/vocab';

const groups = STARTER_VOCAB.packingGroups;
const pick = (seasons: string[], holidays: string[]) => suggestPackingGroup(groups, { seasons, holidays })?.name ?? null;

describe('packing group suggestion (Amanda, clarification 1)', () => {
  it('Christmas + Winter goes to the shared group, not Christmas only', () => {
    expect(pick(['winter'], ['christmas'])).toBe('Christmas/Winter shared');
  });
  it('Christmas alone is Christmas only', () => {
    expect(pick([], ['christmas'])).toBe('Christmas only');
  });
  it('Winter alone is Winter only', () => {
    expect(pick(['winter'], [])).toBe('Winter only');
  });
  it('no tags, no suggestion', () => {
    expect(pick([], [])).toBeNull();
  });
  it('ignores deactivated groups', () => {
    const g = groups.map((x) => (x.id === 'christmas-winter-shared' ? { ...x, active: false } : x));
    expect(suggestPackingGroup(g, { seasons: ['winter'], holidays: ['christmas'] })?.name).toBe('Christmas only');
  });
  it('every starter group refers to real season/holiday ids', () => {
    const s = new Set(STARTER_VOCAB.seasons.map((t) => t.id));
    const h = new Set(STARTER_VOCAB.holidays.map((t) => t.id));
    for (const g of groups) {
      g.match.seasons.forEach((x) => expect(s.has(x), `${g.name}: ${x}`).toBe(true));
      g.match.holidays.forEach((x) => expect(h.has(x), `${g.name}: ${x}`).toBe(true));
    }
  });
});

describe('word lists', () => {
  it('slugs are stable and readable', () => {
    expect(slug("Valentine's Day")).toBe('valentine-s-day');
    expect(slug('Wreaths & Garlands')).toBe('wreaths-and-garlands');
  });
  it('adding an existing name (any case) reuses and reactivates it', () => {
    const list = [{ id: 'gold', name: 'Gold', active: false }];
    const { list: out, term } = addTerm(list, ' gold ');
    expect(term.id).toBe('gold');
    expect(out).toHaveLength(1);
    expect(out[0]!.active).toBe(true);
  });
  it('a new name gets a unique id', () => {
    const list = [{ id: 'sage', name: 'Sage', active: true }];
    const { term } = addTerm(list, 'Sage!');
    expect(term.id).toBe('sage-2');
  });
});

describe('reordering (drag to reorder)', () => {
  const list = [
    { id: 'red', name: 'Red', active: true },
    { id: 'old', name: 'Old', active: false },
    { id: 'gold', name: 'Gold', active: true },
    { id: 'sage', name: 'Sage', active: true },
  ];
  it('moves a term among the active ones and keeps hidden terms after them', () => {
    expect(reorderTerms(list, 'sage', 'red').map((t) => t.id)).toEqual(['sage', 'red', 'gold', 'old']);
    expect(reorderTerms(list, 'red', 'sage').map((t) => t.id)).toEqual(['gold', 'sage', 'red', 'old']);
  });
  it('ignores a drop on itself or on an unknown term', () => {
    expect(reorderTerms(list, 'red', 'red')).toBe(list);
    expect(reorderTerms(list, 'red', 'nope')).toBe(list);
  });
});

describe('a starter term added later (Mix, Dec 28)', () => {
  const plain = { id: 'plain', name: 'Plain', active: true };
  it('joins lists saved before it existed, after her own terms', () => {
    expect(vocabFrom({ visualEffects: [plain] }).visualEffects.map((t) => t.id)).toEqual(['plain', 'mix']);
  });
  it('is not added twice, nor brought back once renamed or turned off', () => {
    const off = [plain, { id: 'mix', name: 'Mixed finish', active: false }];
    expect(vocabFrom({ visualEffects: off }).visualEffects).toEqual(off);
    const own = [plain, { id: 'mix-2', name: 'mix', active: true }];
    expect(vocabFrom({ visualEffects: own }).visualEffects).toEqual(own);
    expect(vocabFrom({}).visualEffects.filter((t) => t.id === 'mix')).toHaveLength(1);
  });
});
