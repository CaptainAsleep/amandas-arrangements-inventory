/**
 * Pure normalisation of what the model reads off a receipt (R01c).
 * The model is asked for plain strings and dollar numbers; this turns them
 * into the app's shapes and drops anything implausible rather than guess.
 */
export interface ReceiptReading {
  retailer: string | null;
  storeLocation: string | null;
  /** YYYY-MM-DD */
  date: string | null;
  subtotalCents: number | null;
  discountCents: number | null;
  taxCents: number | null;
  totalCents: number | null;
  items: ReadLine[];
}

/** One printed line item, in the shape of a receipt line (R01a). */
export interface ReadLine {
  itemNumber: string;
  description: string;
  purchaseQty: number;
  regularPriceCents: number | null;
  actualPriceCents: number | null;
  lineDiscountCents: number | null;
  lineTotalCents: number | null;
}

export const EMPTY_READING: ReceiptReading = {
  retailer: null,
  storeLocation: null,
  date: null,
  subtotalCents: null,
  discountCents: null,
  taxCents: null,
  totalCents: null,
  items: [],
};

function text(v: unknown, max = 80): string | null {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t || /^(null|none|n\/a|unknown)$/i.test(t)) return null;
  return t.slice(0, max);
}

/** "HOBBY LOBBY #312" → "Hobby Lobby #312"; mixed case is left alone. */
export function tidyName(s: string | null): string | null {
  if (!s) return null;
  if (s !== s.toUpperCase()) return s;
  const titled = s.toLowerCase().replace(/(^|[\s&/-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
  // Keep a trailing two-letter state code upper case: "Okemos, Mi" → "Okemos, MI".
  return titled.replace(/,\s*([A-Za-z]{2})$/, (_, st: string) => `, ${st.toUpperCase()}`);
}

/** Accepts ISO, M/D/YYYY, M/D/YY, M-D-YYYY. Rejects impossible or far-off dates. */
export function normalizeDate(v: unknown, today = new Date()): string | null {
  const s = text(v, 20);
  if (!s) return null;
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else if ((match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s))) {
    [m, d, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (y < 100) y += 2000;
  } else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  const ahead = (dt.getTime() - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000;
  if (ahead > 2 || y < 1990) return null; // receipts aren't from the future or the distant past
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function toCents(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number.parseFloat(v.replace(/[$,\s]/g, '')) : Number.NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100_000) return null;
  return Math.round(n * 100);
}

export function normalizeReading(raw: unknown, today = new Date()): ReceiptReading {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    retailer: tidyName(text(r.store)),
    storeLocation: tidyName(text(r.location)),
    date: normalizeDate(r.date, today),
    subtotalCents: toCents(r.subtotal),
    discountCents: toCents(r.discount),
    taxCents: toCents(r.tax),
    totalCents: toCents(r.total),
    items: normalizeItems(r.items),
  };
}

export function normalizeItems(v: unknown): ReadLine[] {
  if (!Array.isArray(v)) return [];
  const out: ReadLine[] = [];
  for (const raw of v.slice(0, 200)) {
    if (!raw || typeof raw !== 'object') continue;
    const it = raw as Record<string, unknown>;
    const description = text(it.description, 120);
    if (!description) continue;
    const q = typeof it.quantity === 'number' ? it.quantity : Number.parseFloat(String(it.quantity ?? ''));
    const purchaseQty = Number.isInteger(q) && q > 0 && q < 1000 ? q : 1;
    let actual = toCents(it.unitPrice);
    const total = toCents(it.lineTotal);
    // A printed total with no unit price: work the unit price out when it divides evenly.
    if (actual === null && total !== null && total % purchaseQty === 0) actual = total / purchaseQty;
    let regular = toCents(it.regularPrice);
    if (regular !== null && actual !== null && regular <= actual) regular = null; // only kept when it was a sale
    let discount = toCents(it.discount) || null;
    // A sale shown as "regular − discount" (Hobby Lobby: "50% ($19.99 − $10.00)  9.99"): the price charged
    // already has the discount taken off. Keep the regular price as history; don't subtract the discount again.
    if (discount && regular !== null && actual !== null) {
      const perUnit = Math.abs(regular - discount - actual) <= 1;
      const perLine = Math.abs(regular * purchaseQty - discount - actual * purchaseQty) <= purchaseQty;
      if (perUnit || perLine) discount = null;
    }
    // Never let a discount make a line negative or bigger than what was paid: it can't be a real deduction.
    if (discount && actual !== null && discount >= actual * purchaseQty) discount = null;
    // A coupon printed under the item, with the line amount printed before it: let the app take the coupon off.
    const lineTotalCents = discount && total !== null && actual !== null && total === actual * purchaseQty ? null : total;
    out.push({
      itemNumber: text(it.itemNumber, 40) ?? '',
      description: tidyName(description) ?? description,
      purchaseQty,
      regularPriceCents: regular,
      actualPriceCents: actual,
      lineDiscountCents: discount,
      lineTotalCents,
    });
  }
  return out;
}

export function readingIsEmpty(r: ReceiptReading): boolean {
  return r.items.length === 0 && Object.entries(r).every(([k, v]) => k === 'items' || v === null);
}

/** What's already on the receipt, for spotting lines read twice. */
export interface ExistingLine {
  itemNumber: string;
  description: string;
  lineTotalCents: number | null;
  actualPriceCents: number | null;
  purchaseQty: number;
}

function amount(l: { lineTotalCents: number | null; actualPriceCents: number | null; purchaseQty: number }): number | null {
  return l.lineTotalCents ?? (l.actualPriceCents === null ? null : l.actualPriceCents * l.purchaseQty);
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Marks read lines that look like ones already on the receipt (same item number,
 * or same description and amount). They're shown unticked rather than dropped:
 * a store can print the same item twice when it was rung up twice.
 */
export function markDuplicates(read: ReadLine[], existing: ExistingLine[]): { line: ReadLine; duplicate: boolean }[] {
  const pool = [...existing];
  return read.map((line) => {
    const i = pool.findIndex((e) =>
      line.itemNumber && e.itemNumber
        ? norm(line.itemNumber) === norm(e.itemNumber)
        : norm(line.description) === norm(e.description) && amount(line) === amount(e),
    );
    if (i >= 0) pool.splice(i, 1); // each existing line can only explain one read line
    return { line, duplicate: i >= 0 };
  });
}

const lineKey = (l: ReadLine) => `${norm(l.itemNumber)}|${norm(l.description)}|${l.purchaseQty}|${amount(l) ?? ''}`;

/** Most lines one join between neighboring photos can repeat. */
const MAX_SEAM = 6;

/**
 * Joins readings of consecutive batches of one long receipt's photos.
 * Neighboring photos overlap, so the last lines of one batch can come back as
 * the first lines of the next: the longest run that ends one batch and starts
 * the next (up to a few lines) is kept once. Store, place and date come from
 * the first batch that has them; totals from the last (they print at the bottom).
 */
export function mergeBatches(batches: ReceiptReading[]): { reading: ReceiptReading; seamRepeats: number } {
  let items: ReadLine[] = [];
  let seamRepeats = 0;
  for (const b of batches) {
    let k = Math.min(MAX_SEAM, items.length, b.items.length);
    for (; k > 0; k--) {
      const tail = items.slice(items.length - k).map(lineKey);
      if (b.items.slice(0, k).every((l, i) => lineKey(l) === tail[i])) break;
    }
    seamRepeats += k;
    items = items.concat(b.items.slice(k));
  }
  const first = <K extends keyof ReceiptReading>(key: K) => batches.find((b) => b[key] !== null)?.[key] ?? null;
  const last = <K extends keyof ReceiptReading>(key: K) => [...batches].reverse().find((b) => b[key] !== null)?.[key] ?? null;
  return {
    reading: {
      retailer: first('retailer') as string | null,
      storeLocation: first('storeLocation') as string | null,
      date: first('date') as string | null,
      subtotalCents: last('subtotalCents') as number | null,
      discountCents: last('discountCents') as number | null,
      taxCents: last('taxCents') as number | null,
      totalCents: last('totalCents') as number | null,
      items,
    },
    seamRepeats,
  };
}

/** Splits n photos into consecutive batches of at most `size`, as even as possible (7 → 4 + 3). */
export function batchRanges(n: number, size: number): [number, number][] {
  const count = Math.ceil(n / size);
  const out: [number, number][] = [];
  let start = 0;
  for (let i = 0; i < count; i++) {
    const len = Math.floor(n / count) + (i < n % count ? 1 : 0);
    out.push([start, start + len]);
    start += len;
  }
  return out;
}
