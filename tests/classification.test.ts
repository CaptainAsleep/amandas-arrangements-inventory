/**
 * Classification v1.1 (December 15, 2026) acceptance tests that are pure logic.
 * IDs refer to §6 of the brief. Saving, reload and on-screen behavior are
 * checked again end to end in the browser.
 */
import { describe, expect, it } from 'vitest';
import {
  CATEGORIES,
  COLOR_FAMILIES,
  STARTER_COLORS,
  STARTER_LISTS,
  applicableKeys,
  fieldsFor,
  hiddenValues,
  optionsFor,
  toggleEmbellishment,
} from '../src/domain/classification';
import { NO_FILTERS, byCategory, colorSet, filterProducts, tapFullness, type Filters, type SearchContext } from '../src/domain/search';
import { STARTER_VOCAB, upgradeVocab, type Vocab } from '../src/domain/vocab';
import { mergedFieldValue, missingForComplete, type Product } from '../src/data/model';

const prod = (id: string, o: Partial<Product>): Product => ({
  id,
  name: id,
  description: '',
  kind: 'item',
  tracking: 'counted',
  categoryId: null,
  attrs: {},
  colors: [],
  seasons: [],
  holidays: [],
  packingGroupId: null,
  status: 'active',
  ownedQty: 1,
  availableQty: 1,
  ...o,
});
const ctxWith = (vocab: Vocab = STARTER_VOCAB): SearchContext => ({
  vocab,
  holdingsByProduct: new Map(),
  locationById: new Map(),
  places: [],
  placeById: new Map(),
  isDraft: () => false,
});
const ctx = ctxWith();
const find = (ps: Product[], f: Partial<Filters>, c = ctx) =>
  filterProducts(ps, { ...NO_FILTERS, ...f }, c)
    .map((p) => p.name)
    .sort();
const keys = (cat: string, attrs = {}) => fieldsFor(cat, attrs).map((f) => f.key);

describe('19: a clean installation has exactly the approved lists', () => {
  it('nine categories, nine families, 45 unique colors', () => {
    expect(CATEGORIES.map((c) => c.name)).toEqual([
      'Florals',
      'Greenery',
      'Vessels',
      'Garlands',
      'Wreaths',
      'Christmas Trees',
      'Ornaments',
      'Decorative Accessories',
      'Finished Arrangements',
    ]);
    expect(COLOR_FAMILIES.map((f) => f.name)).toEqual([
      'Neutrals',
      'Metallics',
      'Reds',
      'Pinks',
      'Purples',
      'Blues',
      'Greens',
      'Yellows',
      'Oranges',
    ]);
    expect(STARTER_COLORS).toHaveLength(45);
    expect(new Set(STARTER_COLORS.map((c) => c.name)).size).toBe(45);
    const fam = (f: string) => STARTER_COLORS.filter((c) => c.families.includes(f)).map((c) => c.name);
    expect(fam('blues')).toEqual(['Ice Blue', 'Light Blue', 'Dusty Blue', 'Blue', 'Royal Blue', 'Navy', 'Turquoise', 'Teal']);
    expect(fam('yellows')).toEqual(['Pale Yellow', 'Yellow', 'Golden Yellow', 'Yellow Orange']);
    expect(fam('oranges')).toEqual(['Yellow Orange', 'Orange', 'Burnt Orange', 'Rust']);
  });
  it('exact scoped choices, in order, with no extras', () => {
    const names = (k: keyof typeof STARTER_LISTS) => STARTER_LISTS[k].map((t) => t.name);
    expect(names('designRoles')).toEqual(['Background', 'Filler', 'Focal', 'Body', 'Textural Accent', 'Trailing', 'Softening', 'Accent']);
    expect(names('neckWidths')).toEqual(['Bud', 'Small', 'Ideal', 'Medium', 'Wide', 'Extra Wide']);
    expect(names('embellishments')).toEqual(['None', 'Berries', 'Pinecones', 'Ornaments', 'Florals', 'Ribbon/Bows', 'Other']);
    const offered = (field: string, cat: string) =>
      optionsFor(
        fieldsFor(cat, { pieceType: ['greenery'] }).find((f) => f.key === field)!,
        cat,
        STARTER_LISTS.characteristics as never,
      ).map((t: { name: string }) => t.name);
    expect(offered('characteristics', 'florals')).toEqual([
      'Small Blooms',
      'Medium Blooms',
      'Large Blooms',
      'Wispy',
      'Feathery',
      'Flexible',
      'Frosted',
      'Snowy',
      'Glittered',
      'Metallic',
    ]);
    expect(offered('characteristics', 'garlands')).toEqual(['Flexible', 'Frosted', 'Snowy', 'Glittered', 'Metallic']);
    expect(offered('characteristics', 'wreaths')).toEqual(['Frosted', 'Snowy', 'Glittered', 'Metallic']);
    expect(offered('characteristics', 'christmas-trees')).toEqual(['Frosted', 'Flocked', 'Glittered']);
    expect(offered('characteristics', 'finished-arrangements')).toEqual(['Bouquet']);
  });
  it('the starter vocabulary keeps seasons and holidays and adds All Seasons', () => {
    expect(STARTER_VOCAB.seasons.map((s) => s.name)).toEqual(['Spring', 'Summer', 'Fall', 'Winter', 'All Seasons']);
  });
});

describe('01: a new Florals entry', () => {
  it('has no global Type, no vessel controls, Stem and Bush only', () => {
    const k = keys('florals');
    expect(k).toEqual(['physicalForm', 'stemHeight', 'designRoles', 'characteristics', 'fullness']);
    expect(STARTER_LISTS.physicalForms.map((t) => t.name)).toEqual(['Stem', 'Bush']);
  });
  it('category fields are never required; a complete entry needs name, category, photo, color, season', () => {
    expect(missingForComplete({ name: 'Rose', categoryId: 'florals', photo: undefined, colors: [], seasons: [], holidays: [] })).toEqual([
      'photo',
      'color',
      'season or holiday',
    ]);
  });
});

describe('02: exact color tags', () => {
  const golds = ['gold', 'rose-gold', 'golden-yellow', 'champagne', 'bronze'].map((c, i) => prod(`item ${i + 1}`, { colors: [c] }));
  const trimmed = prod('Blue vase with trim', { colors: ['blue'], description: 'gold trim' });
  it('Gold matches only items tagged Gold', () => {
    expect(find([...golds, trimmed], { colors: ['gold'] })).toEqual(['item 1']);
  });
  it('a note mentioning gold is found by text only', () => {
    expect(find([...golds, trimmed], { text: 'gold' })).toEqual(['Blue vase with trim']);
  });
});

describe('03: a vase tagged White and Blue', () => {
  it('appears for each color, and once for both', () => {
    const vase = prod('vase', { colors: ['white', 'blue'], ownedQty: 6 });
    expect(find([vase], { colors: ['white'] })).toEqual(['vase']);
    expect(find([vase], { colors: ['blue'] })).toEqual(['vase']);
    const r = filterProducts([vase], { ...NO_FILTERS, colors: ['white', 'blue'] }, ctx);
    expect(r).toHaveLength(1);
    expect(r.reduce((n, p) => n + p.ownedQty, 0)).toBe(6);
  });
});

describe('04: All Seasons', () => {
  const allSeasons = prod('All Seasons vase', { seasons: ['all-seasons'] });
  const fall = prod('Fall vase', { seasons: ['fall'] });
  it('Spring shows the All Seasons vase, not the Fall one', () => {
    expect(find([allSeasons, fall], { seasons: ['spring'] })).toEqual(['All Seasons vase']);
  });
  it('excluding All Seasons removes it', () => {
    expect(find([allSeasons, fall], { seasons: ['spring'], excludeAllSeasons: true })).toEqual([]);
  });
  it('All Seasons alone finds only All Seasons items; a specific tag still counts when excluding', () => {
    const both = prod('Spring + All Seasons', { seasons: ['spring', 'all-seasons'] });
    expect(find([allSeasons, fall, both], { seasons: ['all-seasons'] })).toEqual(['All Seasons vase', 'Spring + All Seasons']);
    expect(find([allSeasons, fall, both], { seasons: ['spring'], excludeAllSeasons: true })).toEqual(['Spring + All Seasons']);
  });
});

describe('05: Filler + Small Blooms + Fullness 1–2', () => {
  const stem = (name: string, fullness?: number) =>
    prod(name, {
      categoryId: 'florals',
      attrs: { designRoles: ['filler'], characteristics: ['small-blooms'], ...(fullness ? { fullness } : {}) },
    });
  const items = [stem('one', 1), stem('two', 2), stem('four', 4), stem('blank')];
  it('only 1 and 2 match; clearing restores all four', () => {
    const f = { attrs: { designRoles: ['filler'], characteristics: ['small-blooms'] }, fullness: tapFullness(tapFullness([], 1), 2) };
    expect(f.fullness).toEqual([1, 2]);
    expect(find(items, f)).toEqual(['one', 'two']);
    expect(find(items, { ...f, fullness: [] })).toEqual(['blank', 'four', 'one', 'two']);
  });
  it('a range covers the ratings between its ends; unrated is never 1', () => {
    expect(find(items, { fullness: [1, 4] })).toEqual(['four', 'one', 'two']);
    expect(find(items, { fullness: [1] })).toEqual(['one']);
  });
});

describe('07: embellishments', () => {
  it('None clears the rest; an embellishment removes None', () => {
    let e = toggleEmbellishment([], 'berries');
    e = toggleEmbellishment(e, 'pinecones');
    expect(e).toEqual(['berries', 'pinecones']);
    e = toggleEmbellishment(e, 'none');
    expect(e).toEqual(['none']);
    e = toggleEmbellishment(e, 'ornaments');
    expect(e).toEqual(['ornaments']);
  });
  it('a blank record never matches None', () => {
    const blank = prod('blank pine', { categoryId: 'garlands', attrs: { pieceType: ['pine'] } });
    const none = prod('plain pine', { categoryId: 'garlands', attrs: { pieceType: ['pine'], embellishments: ['none'] } });
    expect(find([blank, none], { attrs: { embellishments: ['none'] } })).toEqual(['plain pine']);
  });
});

describe('08–10, 14: fields that depend on other choices', () => {
  it('08: Greenery Type appears on a Greenery garland only', () => {
    expect(keys('garlands', { pieceType: ['greenery'] })).toContain('greeneryType');
    expect(keys('garlands', { pieceType: ['tinsel'] })).not.toContain('greeneryType');
  });
  it('09: an Unlit tree has no Light Color', () => {
    expect(keys('christmas-trees', { lighting: 'unlit' })).not.toContain('lightColor');
    expect(keys('christmas-trees', { lighting: 'pre-lit' })).toContain('lightColor');
  });
  it('10: every ornament type has Style and Visual Effect, and each choice can be searched (Michael, Dec 28)', () => {
    expect(keys('ornaments', {})).toEqual(['ornamentType', 'ornamentSize']);
    expect(STARTER_LISTS.visualEffects.map((t) => t.name)).toEqual(['Plain', 'Sparkle', 'Mix']);
    for (const type of ['ball', 'vertical', 'shaped', 'tree-pick']) {
      expect(keys('ornaments', { ornamentType: type })).toEqual(['ornamentType', 'ornamentSize', 'ornamentStyle', 'visualEffect']);
      for (const style of ['standard', 'specialty'])
        for (const effect of ['plain', 'sparkle', 'mix']) {
          const p = prod('finial', { categoryId: 'ornaments', attrs: { ornamentType: type, ornamentStyle: style, visualEffect: effect } });
          expect(find([p], { attrs: { ornamentStyle: [style], visualEffect: [effect] } })).toEqual(['finial']);
          expect(find([p], { attrs: { visualEffect: ['plain', 'sparkle', 'mix'].filter((e) => e !== effect) } })).toEqual([]);
        }
    }
    // Moved out of Ornaments, they are kept but stop counting.
    const attrs = { ornamentType: 'vertical', ornamentStyle: 'standard', visualEffect: 'sparkle' };
    expect(hiddenValues('wreaths', attrs)).toEqual(['ornamentType', 'ornamentStyle', 'visualEffect']);
    expect(find([prod('x', { categoryId: 'wreaths', attrs })], { attrs: { visualEffect: ['sparkle'] } })).toEqual([]);
  });
  it('14: a Bow topper and an accessory Bow have their own fields', () => {
    expect(keys('decorative-accessories', { accessoryType: 'tree-topper' })).toEqual([
      'accessoryType',
      'topperStyle',
      'lighting',
      'heightIn',
    ]);
    expect(keys('decorative-accessories', { accessoryType: 'bow' })).toEqual(['accessoryType', 'bowSize']);
  });
  it('a category change keeps shared fields and hides the rest', () => {
    const attrs = { characteristics: ['frosted'], neckWidth: 'ideal', fullness: 3 };
    expect(hiddenValues('wreaths', attrs)).toEqual(['neckWidth']);
    expect([...applicableKeys('wreaths', attrs)]).toEqual(expect.arrayContaining(['characteristics', 'fullness']));
  });
  it('garlands offer Above Cabinets and no other placement', () => {
    const f = fieldsFor('garlands').find((x) => x.key === 'placement')!;
    expect(optionsFor(f, 'garlands', STARTER_LISTS.placements).map((t) => t.name)).toEqual(['Above Cabinets']);
    expect(optionsFor(f, 'vessels', STARTER_LISTS.placements).map((t) => t.name)).not.toContain('Above Cabinets');
  });
});

describe('13: six Specialty designs with six pieces each', () => {
  it('36 pieces in aggregate, six designs to browse', () => {
    const designs = Array.from({ length: 6 }, (_, i) =>
      prod(`design ${i + 1}`, {
        categoryId: 'ornaments',
        attrs: { ornamentType: 'ball', ornamentStyle: 'specialty' },
        ownedQty: 6,
        availableQty: 6,
      }),
    );
    const r = filterProducts(designs, { ...NO_FILTERS, attrs: { ornamentStyle: ['specialty'] } }, ctx);
    expect(r).toHaveLength(6);
    expect(r.reduce((n, p) => n + p.ownedQty, 0)).toBe(36);
    expect(byCategory(r)).toHaveLength(1);
  });
});

describe('Frosted is one term everywhere (answer 2)', () => {
  it('a Frosted search finds every category using it', () => {
    const items = [
      prod('frosted pine stem', { categoryId: 'greenery', attrs: { characteristics: ['frosted'] } }),
      prod('frosted wreath', { categoryId: 'wreaths', attrs: { characteristics: ['frosted'] } }),
      prod('frosted tree', { categoryId: 'christmas-trees', attrs: { characteristics: ['frosted'] } }),
    ];
    expect(find(items, { attrs: { characteristics: ['frosted'] } })).toHaveLength(3);
  });
});

describe('20–25: color families', () => {
  const tagged = (name: string, ...colors: string[]) => prod(name, { colors });
  it('20: All Blues covers all eight starter shades; Blue alone covers only Blue', () => {
    expect(colorSet({ colors: [], colorFamilies: ['blues'] }, STARTER_VOCAB.colors).size).toBe(8);
    const items = ['ice-blue', 'navy', 'blue', 'teal'].map((c) => tagged(c, c));
    expect(find(items, { colorFamilies: ['blues'] })).toHaveLength(4);
    expect(find(items, { colors: ['blue'] })).toEqual(['blue']);
  });
  it('21: Yellow Orange is found by All Yellows, All Oranges and both, once', () => {
    const three = ['a', 'b', 'c'].map((n) => tagged(n, 'yellow-orange'));
    for (const colorFamilies of [['yellows'], ['oranges'], ['yellows', 'oranges']]) {
      expect(filterProducts(three, { ...NO_FILTERS, colorFamilies }, ctx)).toHaveLength(3);
    }
  });
  it('22: All Yellows excludes Rust-only; All Oranges excludes Yellow-only', () => {
    const items = [tagged('yellow-only', 'yellow'), tagged('rust-only', 'rust')];
    expect(find(items, { colorFamilies: ['yellows'] })).toEqual(['yellow-only']);
    expect(find(items, { colorFamilies: ['oranges'] })).toEqual(['rust-only']);
  });
  it('23: Navy or Ice Blue, with Winter and Florals', () => {
    const items = [
      prod('navy winter floral', { categoryId: 'florals', colors: ['navy'], seasons: ['winter'] }),
      prod('ice blue winter floral', { categoryId: 'florals', colors: ['ice-blue'], seasons: ['winter'] }),
      prod('navy winter vase', { categoryId: 'vessels', colors: ['navy'], seasons: ['winter'] }),
      prod('navy spring floral', { categoryId: 'florals', colors: ['navy'], seasons: ['spring'] }),
    ];
    expect(find(items, { colors: ['navy', 'ice-blue'], seasons: ['winter'], categories: ['florals'] })).toEqual([
      'ice blue winter floral',
      'navy winter floral',
    ]);
  });
  it('24: a shade added to Blues later joins All Blues, but not exact Blue', () => {
    const vocab = {
      ...STARTER_VOCAB,
      colors: [...STARTER_VOCAB.colors, { id: 'cornflower', name: 'Cornflower', active: true, families: ['blues'] }],
    };
    const item = tagged('cornflower stem', 'cornflower');
    expect(find([item], { colorFamilies: ['blues'] }, ctxWith(vocab))).toEqual(['cornflower stem']);
    expect(find([item], { colors: ['blue'] }, ctxWith(vocab))).toEqual([]);
  });
  it('25: All Blues plus Navy counts once; clearing All Blues keeps Navy', () => {
    const navy = tagged('navy', 'navy');
    const ice = tagged('ice', 'ice-blue');
    expect(filterProducts([navy, ice], { ...NO_FILTERS, colorFamilies: ['blues'], colors: ['navy'] }, ctx)).toHaveLength(2);
    expect(find([navy, ice], { colorFamilies: [], colors: ['navy'] })).toEqual(['navy']);
  });
});

describe('16 (merge part): merging a term repoints category fields too, without duplicates', () => {
  it('characteristics under attrs are merged and collapse duplicates', () => {
    const rec = { attrs: { characteristics: ['glitter-2', 'glittered'] } };
    expect(mergedFieldValue(rec, 'characteristics', 'glitter-2', 'glittered')).toEqual([
      { field: 'attrs.characteristics', value: ['glittered'] },
    ]);
  });
  it('Height is merged on every field that uses the list', () => {
    expect(mergedFieldValue({ attrs: { height: 'tall-2' } }, 'heights', 'tall-2', 'tall')).toEqual([
      { field: 'attrs.height', value: 'tall' },
    ]);
  });
});

describe('upgrading the MVP word lists (no items yet)', () => {
  const mvp = {
    categories: ['Florals', 'Greenery', 'Wreaths & Garlands', 'Vessels', 'Ornaments', 'Ribbon', 'Accents', 'Lighting', 'Arrangements'].map(
      (n) => ({
        id: n
          .toLowerCase()
          .replace(/&/g, 'and')
          .replace(/[^a-z0-9]+/g, '-'),
        name: n,
        active: true,
      }),
    ),
    colors: [{ id: 'red', name: 'Red', active: true }],
    designRoles: ['Focal', 'Secondary', 'Filler', 'Background stem', 'Line', 'Accent', 'Trailing', 'Texture'].map((n) => ({
      id: n.toLowerCase().replace(/ /g, '-'),
      name: n,
      active: true,
    })),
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
    ].map((n) => ({
      id: n.toLowerCase().replace(/ /g, '-'),
      name: n,
      active: true,
    })),
    seasons: STARTER_VOCAB.seasons.filter((s) => s.id !== 'all-seasons'),
    holidays: [...STARTER_VOCAB.holidays, { id: 'birthday', name: 'Birthday', active: true }],
    packingGroups: STARTER_VOCAB.packingGroups.slice(0, 2),
  };
  it('replaces untouched starters, keeps seasons, holidays and packing groups exactly, adds All Seasons', () => {
    const { vocab, needsDecision } = upgradeVocab(mvp);
    expect(vocab.colors).toHaveLength(45);
    expect(vocab.characteristics.map((t) => t.name)).toEqual(STARTER_LISTS.characteristics.map((t) => t.name));
    expect(vocab.designRoles.map((t) => t.name)).toEqual([
      'Background',
      'Filler',
      'Focal',
      'Body',
      'Textural Accent',
      'Trailing',
      'Softening',
      'Accent',
    ]);
    expect(vocab.holidays.map((h) => h.name)).toContain('Birthday');
    expect(vocab.packingGroups).toHaveLength(2);
    expect(vocab.seasons.map((s) => s.id)).toEqual(['spring', 'summer', 'fall', 'winter', 'all-seasons']);
    expect(needsDecision).toEqual([]);
  });
  it('reports a term Amanda added to an old list instead of guessing where it goes', () => {
    const { needsDecision, vocab } = upgradeVocab({ ...mvp, colors: [...mvp.colors, { id: 'mauve', name: 'Mauve', active: true }] });
    expect(needsDecision).toEqual([{ list: 'colors', name: 'Mauve' }]);
    expect((vocab as unknown as { legacy: Record<string, unknown> }).legacy.colors).toBeTruthy();
  });
});
