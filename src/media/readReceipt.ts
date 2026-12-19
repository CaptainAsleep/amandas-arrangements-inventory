/**
 * Reads the store, location, date, totals and line items off a receipt —
 * one photo, several overlapping sections of a long receipt, or a PDF —
 * with Gemini through Firebase AI Logic (R01c). Everything it returns is
 * shown to Amanda to check before anything is saved; manual entry always works.
 *
 * Backend: the Agent Platform Gemini API (formerly Vertex AI), billed to the
 * project's Blaze plan. Calls are protected by Firebase App Check
 * (reCAPTCHA Enterprise on the web) with limited-use tokens.
 */
import { AgentPlatformBackend, getAI, getGenerativeModel, Schema } from 'firebase/ai';
import { getFirebase } from '../lib/firebase';
import { useEmulator } from '../lib/env';
import { EMPTY_READING, normalizeReading, planBatches, type ReadLine, type ReceiptReading } from './receiptReading';
import { bySection, joinSections, type Comparable, type JoinResult, type SectionLines } from './overlap';
import { readingImages, type ProcessedImage } from './process';
import { READING_BUDGET_BYTES, readingPixelsFor } from './sizing';

// Flash-Lite skipped line items and dates on denser receipts in live tests; Flash read them all (~7s).
const MODEL = 'gemini-3.8-flash';
// The model is served from the global location; us-central1 returns 404 for it.
const LOCATION = 'global';

export type ReaderStatus = 'ready' | 'mock' | 'off';

/** Whether automatic reading is available in this build. */
export function readerStatus(): ReaderStatus {
  if (import.meta.env.VITE_RECEIPT_READER === 'mock') return 'mock';
  if (useEmulator) return 'off';
  return import.meta.env.VITE_RECAPTCHA_SITE_KEY ? 'ready' : 'off';
}

const schema = Schema.object({
  properties: {
    store: Schema.string({
      description: 'Store or business name as printed, without store numbers',
      nullable: true,
    }),
    location: Schema.string({
      description: 'City and state of this store, e.g. "Okemos, MI"',
      nullable: true,
    }),
    date: Schema.string({ description: 'Purchase date as YYYY-MM-DD', nullable: true }),
    subtotal: Schema.number({ description: 'Subtotal in dollars', nullable: true }),
    discount: Schema.number({
      description: 'Total of receipt-level discounts or coupons in dollars, as a positive number',
      nullable: true,
    }),
    tax: Schema.number({ description: 'Sales tax in dollars', nullable: true }),
    total: Schema.number({ description: 'Amount paid in dollars', nullable: true }),
    items: Schema.array({
      description:
        'Every purchased item line, photo by photo, top to bottom. Not subtotal, tax, total, payment or coupon summary lines.',
      items: Schema.object({
        properties: {
          itemNumber: Schema.string({ description: 'SKU, UPC or item number printed for the item', nullable: true }),
          description: Schema.string({ description: 'Item description as printed' }),
          quantity: Schema.integer({ description: 'Quantity purchased; 1 if not printed', nullable: true }),
          unitPrice: Schema.number({ description: 'Price charged per unit in dollars, before any line discount', nullable: true }),
          regularPrice: Schema.number({ description: 'Regular or original price per unit, only if a sale price is shown', nullable: true }),
          discount: Schema.number({
            description: 'Discount or coupon applied to this line in dollars, as a positive number',
            nullable: true,
          }),
          lineTotal: Schema.number({ description: 'Amount printed for this line in dollars', nullable: true }),
          section: Schema.integer({ description: 'Number of the photo this line is in, counting from 1', nullable: true }),
          cutOff: Schema.string({
            description: '"top" or "bottom" if the line is cut off by that edge of the photo, otherwise null',
            nullable: true,
          }),
          mark: Schema.integer({
            description: 'A number handwritten in the margin beside this item line, otherwise null',
            nullable: true,
          }),
        },
      }),
    }),
  },
});

const RULES = `Read only what is printed.
List every purchased item line with its item number, description, quantity, unit price, any sale/regular price, any discount on that line, and the line amount.
Lines printed under an item (a sale or discount note, or a quantity line like "4 @ 2.99 each") belong to that item; they are not separate items.
"4 @ 2.99 each" means quantity 4 and unit price 2.99; the line amount is the total for all 4.
A sale shown as a regular price minus a discount, like "Christmas 50% ($19.99 - $10.00)", is already taken off the price charged: put the regular per-unit price (19.99) in regularPrice, the per-unit price actually charged in unitPrice, and leave discount null.
Use discount only for an amount subtracted after the line amount, such as a coupon line with a minus amount printed under the item.
If a receipt prints only a department code and department name for an item, use those as the item number and description.
Use null for anything you can't read clearly rather than guessing. Dates must be YYYY-MM-DD.`;

/**
 * Numbered margin marks: Amanda writes "1", "2", ... in the margin (often with
 * a short line) where one photo ends, so the same number shows in both photos.
 */
const MARKS = `Some receipts have small numbers handwritten in the margin, often next to a short pen line, to show where the photos overlap.
If a handwritten number is beside an item line, or beside the discount lines printed under it, set mark to that number on that item line, in EVERY photo where it appears. If it sits between two items, put it on the item above.
A handwritten number is never an item, price, quantity or item number; set mark to null on lines without one.`;

/**
 * Instructions for one reading; exported for tests. Photos of a long receipt
 * are read photo by photo WITHOUT removing repeats: the app joins neighboring
 * photos itself, where it can tell a line photographed twice from an item
 * bought twice (brief §2).
 */
export function promptFor(parts: number, mode: 'receipt' | 'page', isPdf: boolean): string {
  const photos =
    parts > 1
      ? `Go photo by photo, in the order given. For each photo, list every item line visible in it, top to bottom, and set section to that photo's number (1 to ${parts}).
Neighboring photos overlap, so a line can appear at the bottom of one photo and the top of the next. List it under EACH photo it appears in. Do not remove repeats and do not merge photos; repeats are joined later.
If a line is cut off by the top or bottom edge of a photo, still list whatever is readable and set cutOff to "top" or "bottom".
${MARKS}`
      : `Set section to 1 for every line. If a line is cut off by the top or bottom edge of the photo, list whatever is readable and set cutOff to "top" or "bottom".
${MARKS}`;
  if (mode === 'page') {
    return `${parts > 1 ? `These ${parts} photos are more sections` : 'This is another section'} of a store receipt whose earlier part was already read.
Return the item lines, plus the subtotal, tax and total if they appear here; leave store, location and date null unless printed here.
${photos}
${RULES}`;
  }
  const what =
    parts > 1
      ? `These ${parts} photos are consecutive sections of ONE long store receipt, top to bottom, photographed separately.`
      : isPdf
        ? 'This is a store receipt or online order as a PDF; read every page.'
        : 'This is a photo of a store receipt.';
  return `${what}
Return the store name, the store's city and state, the purchase date, and the subtotal, receipt-level discount, sales tax and total.
${isPdf && parts === 1 ? 'Set section to 1 for every line.' : photos}
${RULES}`;
}

export interface ReadingPart {
  blob: Blob;
  mimeType: string;
}

/** Most photos read in one request; a longer receipt is read in batches. */
export const BATCH_SECTIONS = 5;
/** Sections one receipt can have before saving (phone memory: each photo is held until saved). */
export const MAX_SECTIONS = 30;
/** Batches read at the same time. */
const PARALLEL = 2;

/** One request's worth of photos and what came back. Sections are 1-based across the receipt. */
export interface BatchResult {
  from: number;
  to: number;
  reading: ReceiptReading | null;
  /** Why it couldn't be read, when it couldn't. */
  error: string | null;
}

export interface BatchedReading {
  /** Store, date and totals from the batches that were read. */
  reading: ReceiptReading;
  /** Every line read, joined across photos, with overlaps marked (nothing dropped). */
  join: JoinResult;
  batches: BatchResult[];
  /** Batches that couldn't be read, with why. Each can be retried on its own. */
  failed: { index: number; from: number; to: number; why: string }[];
}

/**
 * Roughly how large a photo's reading copy will be: JPEG size follows pixel
 * count, so the original's size scaled to the reading pixel cap. PDFs go as is.
 */
export function readingBytesEstimate(img: Pick<ProcessedImage, 'original' | 'width' | 'height' | 'contentType'>): number {
  if (img.width === null || img.height === null || img.contentType === 'application/pdf') return img.original.size;
  const cap = readingPixelsFor(BATCH_SECTIONS);
  return Math.round(img.original.size * Math.min(1, cap / (img.width * img.height)));
}

/** Batches for these photos: at most 5 each, and small enough to send (brief §1: request size as well as count). */
export function planReading(imgs: Pick<ProcessedImage, 'original' | 'width' | 'height' | 'contentType'>[]): [number, number][] {
  return planBatches(imgs.map(readingBytesEstimate), BATCH_SECTIONS, READING_BUDGET_BYTES);
}

/** Reads one batch of photos (a..b, 0-based); its lines carry photo numbers within the batch, from 1. */
async function readBatch(imgs: ProcessedImage[], [a, b]: [number, number], mode: 'receipt' | 'page'): Promise<ReceiptReading> {
  return readReceipt(await readingImages(imgs.slice(a, b)), mode);
}

/** Photo numbers within a batch → across the receipt. */
function globalSections(r: ReceiptReading, [a, b]: [number, number]): ReceiptReading {
  const items = bySection(r.items, a + 1, b - a).flatMap((s) => s.lines.map((l) => ({ ...l, section: s.section })));
  return { ...r, items };
}

/**
 * Joins what the batches read: lines photo by photo with overlaps marked,
 * store and date from the first batch that has them, totals from the last.
 * `existing` is the end of the receipt already saved, when pages are added.
 */
export function combineBatches(batches: BatchResult[], existing: { id: string; line: Comparable }[] = []): Omit<BatchedReading, 'batches'> {
  const read = batches.filter((b): b is BatchResult & { reading: ReceiptReading } => b.reading !== null);
  // Lines already carry receipt-wide photo numbers (see readBatch).
  const sections: SectionLines[] = read.flatMap((b) => {
    const m = new Map<number, ReadLine[]>();
    for (let n = b.from; n <= b.to; n++) m.set(n, []);
    let cur = b.from;
    for (const it of b.reading.items) {
      if (it.section && it.section >= b.from && it.section <= b.to) cur = it.section;
      m.get(cur)!.push(it);
    }
    return [...m].map(([section, lines]) => ({ section, lines }));
  });
  const join = joinSections(sections, existing);
  const first = <K extends keyof ReceiptReading>(key: K) => read.find((b) => b.reading[key] !== null)?.reading[key] ?? null;
  const last = <K extends keyof ReceiptReading>(key: K) => [...read].reverse().find((b) => b.reading[key] !== null)?.reading[key] ?? null;
  return {
    reading: {
      retailer: first('retailer') as string | null,
      storeLocation: first('storeLocation') as string | null,
      date: first('date') as string | null,
      subtotalCents: last('subtotalCents') as number | null,
      discountCents: last('discountCents') as number | null,
      taxCents: last('taxCents') as number | null,
      totalCents: last('totalCents') as number | null,
      items: join.lines,
    },
    join,
    failed: batches.flatMap((b, index) => (b.reading ? [] : [{ index, from: b.from, to: b.to, why: b.error ?? 'Not read.' }])),
  };
}

/**
 * Reads any number of sections in batches (two at a time). A batch that fails
 * is kept as failed, with its photos, so it can be retried on its own; the
 * others are used as read. Throws only if nothing at all could be read.
 * `only` re-reads just those batches of an earlier result (retry), keeping the rest.
 */
export async function readSections(
  imgs: ProcessedImage[],
  mode: 'receipt' | 'page' = 'receipt',
  onProgress?: (done: number, of: number) => void,
  opts: {
    existing?: { id: string; line: Comparable }[];
    previous?: BatchResult[];
    only?: number[];
    /** Stands in for the live reader (tests with simulated extraction results). */
    readBatch?: (imgs: ProcessedImage[], range: [number, number], mode: 'receipt' | 'page') => Promise<ReceiptReading>;
  } = {},
): Promise<BatchedReading> {
  const read = opts.readBatch ?? readBatch;
  const batches: BatchResult[] =
    opts.previous?.map((b) => ({ ...b })) ??
    planReading(imgs).map(([a, b]) => ({ from: a + 1, to: b, reading: null, error: null }));
  const todo = opts.only ?? batches.map((_, i) => i);
  let done = 0;
  onProgress?.(0, todo.length);
  let next = 0;
  async function worker() {
    while (next < todo.length) {
      const i = todo[next++]!;
      const b = batches[i]!;
      try {
        b.reading = globalSections(await read(imgs, [b.from - 1, b.to], i === 0 ? mode : 'page'), [b.from - 1, b.to]);
        b.error = null;
      } catch (e) {
        console.warn(`Receipt reading: sections ${b.from}-${b.to} failed`, e);
        b.reading = null;
        b.error = readingFailureReason(e);
      }
      onProgress?.(++done, todo.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, todo.length) }, worker));
  if (!batches.some((b) => b.reading)) throw new Error(batches.find((b) => b.error)?.error ?? 'Nothing could be read.');
  return { ...combineBatches(batches, opts.existing), batches };
}

async function toBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function readReceipt(parts: ReadingPart[], mode: 'receipt' | 'page' = 'receipt'): Promise<ReceiptReading> {
  const status = readerStatus();
  if (status === 'off') return EMPTY_READING;
  if (status === 'mock') {
    await new Promise((r) => setTimeout(r, 600));
    if (mode === 'page') {
      // A later page: one line already on the receipt (to show de-duplication) and one new one.
      return normalizeReading({
        total: 52.6,
        items: [
          { itemNumber: '0457712', description: 'RIBBON WIRED GOLD 2.5IN', quantity: 1, unitPrice: 3.99, lineTotal: 3.99 },
          { itemNumber: '3390012', description: 'PUMPKIN VELVET ORANGE SM', quantity: 2, unitPrice: 2.99, lineTotal: 5.98 },
        ],
      });
    }
    return normalizeReading({
      store: 'HOBBY LOBBY #312',
      location: 'Okemos, MI',
      date: new Date().toISOString().slice(0, 10),
      subtotal: 43.97,
      tax: 2.64,
      total: 46.61,
      items: [
        {
          itemNumber: '1124557',
          description: 'FLORAL STEM YLW SUNFLWR',
          quantity: 3,
          unitPrice: 3.33,
          regularPrice: 6.99,
          lineTotal: 9.99,
        },
        { itemNumber: '2219806', description: 'WREATH GRAPEVINE 24IN', quantity: 1, unitPrice: 29.99, lineTotal: 29.99 },
        { itemNumber: '0457712', description: 'RIBBON WIRED GOLD 2.5IN', quantity: 1, unitPrice: 3.99, lineTotal: 3.99 },
      ],
    });
  }
  const fb = getFirebase();
  if (!fb) return EMPTY_READING;
  const ai = getAI(fb.app, {
    backend: new AgentPlatformBackend(LOCATION),
    useLimitedUseAppCheckTokens: true,
  });
  const model = getGenerativeModel(ai, {
    model: MODEL,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: 0,
    },
  });
  const used = parts.slice(0, BATCH_SECTIONS);
  const request = [
    promptFor(used.length, mode, used.length === 1 && used[0]!.mimeType === 'application/pdf'),
    ...(await Promise.all(
      used.map(async (p) => ({ type: 'inlineData' as const, inlineData: { data: await toBase64(p.blob), mimeType: p.mimeType } })),
    )),
  ];
  const result = await withRetries(() => model.generateContent(request));
  return normalizeReading(JSON.parse(result.response.text()));
}

/** Waits between attempts, in ms. Refused requests aren't billed. */
export const RETRY_DELAYS = [1500, 3000, 5000, 8000];

/**
 * Google intermittently refuses requests with 403 "eligible paid billing
 * account" while a new billing account settles, and with 429/5xx under load.
 * Those are worth retrying; anything else (a bad request) fails at once.
 */
export function isRetryable(e: unknown): boolean {
  const m = String((e as Error)?.message ?? e);
  return /\[(403|408|429|500|502|503|504)\b/.test(m) || /fetch-error|network|Failed to fetch|Load failed/i.test(m) || isCutOff(e);
}

/**
 * The request was cut off before Google answered. On an iPhone this is what
 * happens when the app goes to the background (screen locks, another app
 * opens) mid-reading: Safari aborts the fetch with "Fetch is aborted".
 * Also the SDK's own 3-minute time limit. Safe to send again.
 */
export function isCutOff(e: unknown): boolean {
  const err = e as { name?: string; message?: string } | undefined;
  return err?.name === 'AbortError' || /abort|timeout has expired/i.test(String(err?.message ?? e));
}

/** Resolves once the app is on screen again (at once if it already is). */
function whenVisible(): Promise<void> {
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return Promise.resolve();
  return new Promise((resolve) => {
    const on = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', on);
      resolve();
    };
    document.addEventListener('visibilitychange', on);
  });
}

export async function withRetries<T>(
  call: () => Promise<T>,
  delays = RETRY_DELAYS,
  sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)),
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (e) {
      if (attempt >= delays.length || !isRetryable(e)) throw e;
      console.warn(`Receipt reading: attempt ${attempt + 1} refused, retrying`, e);
      // A reading cut off because the app went to the background resumes when Amanda comes back.
      await whenVisible();
      await sleep(delays[attempt]!);
    }
  }
}

/**
 * A short, plain reason for a failed reading, shown under "Couldn't read this
 * one" so a problem can be told apart from a hard-to-read photo.
 */
export function readingFailureReason(e: unknown): string {
  const m = String((e as Error)?.message ?? e);
  if (/TOO_LARGE/.test(m)) return m.replace(/^.*TOO_LARGE:\s*/, '');
  if (/\[413/.test(m)) return 'The photos were too large to send together. Read fewer sections at once, or add the rest as a page after saving.';
  if (/AppCheck|attestation/i.test(m)) return 'Security check refused (App Check).';
  if (/eligible paid billing/i.test(m)) return 'Google refused: billing not yet accepted for AI.';
  if (/\[429/.test(m)) return 'Google is busy (rate limit). Try again in a minute.';
  if (/\[404/.test(m)) return 'Reading model not found.';
  if (/\[403/.test(m)) return 'Google refused the request (403).';
  if (isCutOff(e)) return 'The connection was cut off before the reading finished. Keep the app open while it reads, then try again.';
  if (/Failed to fetch|Load failed|network|offline/i.test(m)) return 'No connection.';
  if (/JSON/i.test(m)) return 'The reading came back garbled.';
  // Drop the long Google address so the part that explains the failure shows.
  return m
    .replace(/^FirebaseError:\s*/, '')
    .replace(/^AI:\s*/, '')
    .replace(/Error fetching from \S+:\s/, '')
    .slice(0, 160);
}
