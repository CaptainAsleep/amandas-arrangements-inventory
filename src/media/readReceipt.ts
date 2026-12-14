/**
 * Reads the store, location, date and totals off a receipt photo or PDF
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
import { EMPTY_READING, normalizeReading, type ReceiptReading } from './receiptReading';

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
      description: 'Every purchased item line, in printed order. Not subtotal, tax, total, payment or coupon summary lines.',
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
        },
      }),
    }),
  },
});

const PROMPT = `This is a photo or PDF of a store receipt. Read only what is printed.
Return the store name, the store's city and state, the purchase date, and the subtotal, receipt-level discount, sales tax and total.
Also list every purchased item line with its item number, description, quantity, unit price, any sale/regular price, any discount on that line, and the line amount.
A discount or coupon printed under an item belongs to that item.
Use null for anything you can't read clearly rather than guessing. Dates must be YYYY-MM-DD.`;

async function toBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function readReceipt(file: Blob, mimeType: string): Promise<ReceiptReading> {
  const status = readerStatus();
  if (status === 'off') return EMPTY_READING;
  if (status === 'mock') {
    await new Promise((r) => setTimeout(r, 600));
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
  const request = [PROMPT, { type: 'inlineData' as const, inlineData: { data: await toBase64(file), mimeType } }];
  let result;
  try {
    result = await model.generateContent(request);
  } catch (first) {
    // One retry: a fresh App Check token is minted per call and is occasionally refused.
    console.warn('Receipt reading: retrying once', first);
    await new Promise((r) => setTimeout(r, 1500));
    result = await model.generateContent(request);
  }
  return normalizeReading(JSON.parse(result.response.text()));
}
