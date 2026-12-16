import { describe, expect, it } from 'vitest';
import { colorsInName } from '../src/domain/classification';
import { itemNumberMatches, nameMatches } from '../src/domain/matching';
import { STARTER_VOCAB } from '../src/domain/vocab';
import type { ReceiptLine } from '../src/domain/receipts';
import type { Product } from '../src/data/model';

const prod = (id: string, name: string, o: Partial<Product> = {}): Product => ({
  id, name, description: '', kind: 'item', tracking: 'counted', categoryId: null, attrs: {}, colors: [], seasons: [], holidays: [],
  packingGroupId: null, status: 'active', ownedQty: 1, availableQty: 1, ...o,
});
const line = (id: string, itemNumber: string, productId: string | null, productIds?: string[]): ReceiptLine =>
  ({ id, seq: 1, itemNumber, description: 'X', purchaseQty: 1, regularPriceCents: null, actualPriceCents: 100, lineDiscountCents: null, lineTotalCents: null, class: 'inventory', expectedUnits: 1, recordedUnits: 1, productId, productIds }) as ReceiptLine;

describe('item number suggestions (Dec 15 §3)', () => {
  const products = new Map(['a', 'b', 'c', 'd', 'e'].map((id) => [id, prod(id, `Item ${id}`)]));
  const receipts = [
    { id: 'r1', retailer: 'Michaels' },
    { id: 'r2', retailer: 'Hobby Lobby' },
    { id: 'r3', retailer: 'HOBBY LOBBY #312' },
  ];
  const lines = new Map<string, ReceiptLine[]>([
    ['r1', [line('l1', '400123', 'a')]],
    ['r2', ['a', 'b', 'c'].map((p, i) => line(`h${i}`, '104000000', p))],
    ['r3', [line('h9', '104000000', 'd', ['d', 'e'])]],
  ]);
  it('the same store and number suggests what was recorded before', () => {
    expect(itemNumberMatches({ id: 'new', itemNumber: '400123' }, 'Michaels', receipts, lines, products).products.map((p) => p.id)).toEqual(['a']);
  });
  it('another store’s identical number is not a match', () => {
    expect(itemNumberMatches({ id: 'new', itemNumber: '400123' }, 'Hobby Lobby', receipts, lines, products).products).toEqual([]);
  });
  it('a department number used for many items is generic: no list, no alert', () => {
    expect(itemNumberMatches({ id: 'new', itemNumber: '104000000' }, 'Hobby Lobby', receipts, lines, products)).toEqual({ products: [], generic: true });
  });
  it('a blank number suggests nothing', () => {
    expect(itemNumberMatches({ id: 'new', itemNumber: '' }, 'Michaels', receipts, lines, products).products).toEqual([]);
  });
});

describe('name suggestions', () => {
  const ps = [prod('1', 'Large Golden Sunflower Stem'), prod('2', 'White feather spray'), prod('3', 'Old wreath', { status: 'retired' })];
  it('partial, case-insensitive, by shared words', () => {
    expect(nameMatches('SUNFL', ps).map((p) => p.id)).toEqual(['1']);
    expect(nameMatches('feather pick', ps).map((p) => p.id)).toEqual(['2']);
  });
  it('ignores short and filler words, and retired items', () => {
    expect(nameMatches('a set of', ps)).toEqual([]);
    expect(nameMatches('wreath', ps)).toEqual([]);
  });
});

describe('colors in a name (Dec 15 §8)', () => {
  const names = (n: string) => colorsInName(n, STARTER_VOCAB.colors).map((id) => STARTER_VOCAB.colors.find((c) => c.id === id)!.name);
  it('suggests whole color names', () => {
    expect(names('White Feather')).toEqual(['White']);
    expect(names('navy & ice blue ornament')).toEqual(['Ice Blue', 'Navy']);
  });
  it('never Gold from Golden Yellow or Rose Gold, nor from "golden"', () => {
    expect(names('Golden Yellow mum')).toEqual(['Golden Yellow']);
    expect(names('Rose Gold vase')).toEqual(['Rose Gold']);
    expect(names('Large Golden Sunflower')).toEqual([]);
  });
});
