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

const MODEL = 'gemini-3.5-flash-lite';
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
    }),
    location: Schema.string({
      description: 'City and state of this store, e.g. "Okemos, MI"',
    }),
    date: Schema.string({ description: 'Purchase date as YYYY-MM-DD' }),
    subtotal: Schema.number({ description: 'Subtotal in dollars' }),
    discount: Schema.number({
      description: 'Total of receipt-level discounts or coupons in dollars, as a positive number',
    }),
    tax: Schema.number({ description: 'Sales tax in dollars' }),
    total: Schema.number({ description: 'Amount paid in dollars' }),
  },
  optionalProperties: ['store', 'location', 'date', 'subtotal', 'discount', 'tax', 'total'],
});

const PROMPT = `This is a photo or PDF of a store receipt. Read only what is printed.
Return the store name, the store's city and state, the purchase date, and the subtotal, receipt-level discount, sales tax and total.
Leave out anything you can't read clearly rather than guessing. Dates must be YYYY-MM-DD.`;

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
  const result = await model.generateContent([
    PROMPT,
    {
      type: 'inlineData',
      inlineData: { data: await toBase64(file), mimeType },
    },
  ]);
  return normalizeReading(JSON.parse(result.response.text()));
}
