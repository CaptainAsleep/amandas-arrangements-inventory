/**
 * Gentle "you may already have this" suggestions (Amanda, Dec 15, §3).
 * Suggestions only: nothing is ever linked or merged without her tap.
 */
import type { Product } from '../data/model';
import type { ReceiptLine } from './receipts';

/** More products than this under one item number means a department code, not a product. */
export const GENERIC_ITEM_NUMBER = 3;

/** "HOBBY LOBBY #312" and "Hobby Lobby" are the same store. */
export const normRetailer = (s: string | null | undefined): string =>
  (s ?? '')
    .toLowerCase()
    .replace(/#\s*\d+/g, '')
    .replace(/[^a-z0-9]/g, '');

export interface ItemNumberMatch {
  /** Products recorded from this store under this item number. */
  products: Product[];
  /** Too many different products share the number (e.g. Hobby Lobby's "104000000 Christmas"). */
  generic: boolean;
}

/**
 * Products previously recorded from the same store under the same printed item
 * number. A shared number doesn't prove a shared product, so these are only
 * shown, never applied.
 */
export function itemNumberMatches(
  line: Pick<ReceiptLine, 'id' | 'itemNumber'>,
  retailer: string,
  receipts: { id: string; retailer: string }[],
  linesByReceipt: Map<string, ReceiptLine[]>,
  productById: Map<string, Product>,
): ItemNumberMatch {
  const num = (line.itemNumber ?? '').trim();
  if (!num) return { products: [], generic: false };
  const store = normRetailer(retailer);
  const ids = new Set<string>();
  for (const r of receipts) {
    if (!store || normRetailer(r.retailer) !== store) continue;
    for (const l of linesByReceipt.get(r.id) ?? []) {
      if (l.id === line.id || (l.itemNumber ?? '').trim() !== num) continue;
      for (const pid of [...(l.productIds ?? []), ...(l.productId ? [l.productId] : [])]) ids.add(pid);
    }
  }
  const products = [...ids].map((id) => productById.get(id)).filter((p): p is Product => Boolean(p && p.status !== 'retired'));
  return products.length > GENERIC_ITEM_NUMBER ? { products: [], generic: true } : { products, generic: false };
}

const STOP = new Set(['the', 'and', 'with', 'for', 'set', 'pack', 'piece', 'pieces']);
const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));

/**
 * Existing products sharing descriptive words with a name being typed:
 * partial and case-insensitive ("sunfl" finds "Large Golden Sunflower Stem").
 */
export function nameMatches(typed: string, products: Product[], limit = 4): Product[] {
  const want = words(typed);
  if (!want.length) return [];
  return products
    .filter((p) => p.status !== 'retired')
    .map((p) => {
      const have = words(p.name);
      return { p, s: want.filter((w) => have.some((h) => h.includes(w) || w.includes(h))).length };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.p.name.localeCompare(b.p.name))
    .slice(0, limit)
    .map((x) => x.p);
}
