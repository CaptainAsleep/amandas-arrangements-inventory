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
}

export const EMPTY_READING: ReceiptReading = {
  retailer: null,
  storeLocation: null,
  date: null,
  subtotalCents: null,
  discountCents: null,
  taxCents: null,
  totalCents: null,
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
  };
}

export function readingIsEmpty(r: ReceiptReading): boolean {
  return Object.values(r).every((v) => v === null);
}
