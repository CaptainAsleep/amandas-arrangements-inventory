/** Typing something that belongs in another category (Michael, Dec 28). */
import { describe, expect, it } from 'vitest';
import { STARTER_LISTS } from '../src/domain/classification';
import { namedElsewhere, typedElsewhere } from '../src/domain/elsewhere';
import type { Term, Vocab } from '../src/domain/vocab';

const vocab = STARTER_LISTS as unknown as Vocab;
const T = 'christmas-trees';
const O = 'ornaments';

describe('what is typed belongs in another category', () => {
  it('a tree topper typed under Ornaments or Christmas Trees points to Decorative Accessories, while typing', () => {
    for (const text of ['Tree Topper', 'tree toppers', 'tree top'])
      for (const c of [T, O])
        expect(typedElsewhere(text, c, vocab, c === O ? vocab.ornamentTypes : [])).toMatchObject({
          categoryId: 'decorative-accessories',
          name: 'Tree Topper',
          type: { field: 'accessoryType', id: 'tree-topper' },
        });
  });
  it('still points there when Tree Topper was already added by hand to Ornaments, and never back to Ornaments', () => {
    const mine: Term = { ...vocab.ornamentTypes[0]!, id: 'tree-topper', name: 'Tree Topper' };
    const v = { ...vocab, ornamentTypes: [...vocab.ornamentTypes, mine] } as Vocab;
    expect(typedElsewhere('Tree Topper', O, v, v.ornamentTypes)?.categoryId).toBe('decorative-accessories');
    expect(typedElsewhere('Tree Topper', 'decorative-accessories', v, v.accessoryTypes)).toBeNull();
    expect(namedElsewhere('Gold tree topper', 'decorative-accessories', v)).toBeNull();
  });
  it('stays quiet when several fit, when it belongs here, or when it is new', () => {
    expect(typedElsewhere('tree', T, vocab)).toBeNull();
    expect(typedElsewhere('Tree Pick', O, vocab, vocab.ornamentTypes)).toBeNull();
    expect(typedElsewhere('Icicle', O, vocab, vocab.ornamentTypes)).toBeNull();
    expect(typedElsewhere('Other', O, vocab, vocab.ornamentTypes)).toBeNull();
  });
  it('knows a category by its own name, and short exact words', () => {
    expect(typedElsewhere('wreath', O, vocab, vocab.ornamentTypes)).toMatchObject({ categoryId: 'wreaths', type: null });
    expect(typedElsewhere('bow', O, vocab, vocab.ornamentTypes)).toMatchObject({ name: 'Bow', categoryId: 'decorative-accessories' });
  });
  it('reads a name only for a full two-word kind', () => {
    expect(namedElsewhere('Gold star tree topper', T, vocab)?.name).toBe('Tree Topper');
    expect(namedElsewhere('Gold star tree topper', null, vocab)?.name).toBe('Tree Topper');
    expect(namedElsewhere('Wreath with red bow', 'wreaths', vocab)).toBeNull();
    expect(namedElsewhere('Christmas tree ornament', O, vocab)).toBeNull();
  });
});
