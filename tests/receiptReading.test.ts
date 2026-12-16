import { describe, expect, it } from 'vitest';
import { normalizeDate, normalizeReading, readingIsEmpty, tidyName, toCents } from '../src/media/receiptReading';

const today = new Date(2026, 11, 14);

describe('reading a receipt (R01c)', () => {
  it('normalizes a typical reading', () => {
    expect(
      normalizeReading(
        { store: 'HOBBY LOBBY', location: 'OKEMOS, MI', date: '12/10/2026', subtotal: 43.97, tax: '2.64', total: '$46.61' },
        today,
      ),
    ).toEqual({
      retailer: 'Hobby Lobby',
      storeLocation: 'Okemos, MI',
      date: '2026-12-10',
      subtotalCents: 4397,
      discountCents: null,
      taxCents: 264,
      totalCents: 4661,
      items: [],
    });
  });
  it('keeps mixed-case names as printed', () => {
    expect(tidyName('Michaels')).toBe('Michaels');
    expect(tidyName('T.J. MAXX')).toBe('T.j. Maxx');
  });
  it('accepts common date formats and rejects impossible or future ones', () => {
    expect(normalizeDate('2026-12-01', today)).toBe('2026-12-01');
    expect(normalizeDate('12/1/26', today)).toBe('2026-12-01');
    expect(normalizeDate('02/30/2026', today)).toBeNull();
    expect(normalizeDate('2027-06-01', today)).toBeNull();
    expect(normalizeDate('Dec 1', today)).toBeNull();
  });
  it('drops implausible money rather than guessing', () => {
    expect(toCents(-5)).toBeNull();
    expect(toCents('abc')).toBeNull();
    expect(toCents(0)).toBe(0);
  });
  it('treats placeholder text and garbage as empty', () => {
    const r = normalizeReading({ store: 'unknown', location: 'N/A', date: 'none' }, today);
    expect(readingIsEmpty(r)).toBe(true);
    expect(readingIsEmpty(normalizeReading(null, today))).toBe(true);
  });
});

describe('reading line items (R01a)', () => {
  it('turns printed items into receipt lines', () => {
    const r = normalizeReading(
      {
        items: [
          { itemNumber: '1124557', description: 'FLORAL STEM YLW', quantity: 3, unitPrice: 3.33, regularPrice: 6.99, lineTotal: 9.99 },
          { description: 'WREATH 24IN', lineTotal: 29.99 },
          { description: 'RIBBON GOLD', quantity: 2, lineTotal: 7.98, discount: 1 },
          { description: '', lineTotal: 5 },
          'junk',
        ],
      },
      today,
    );
    expect(r.items).toEqual([
      {
        itemNumber: '1124557',
        description: 'Floral Stem Ylw',
        purchaseQty: 3,
        regularPriceCents: 699,
        actualPriceCents: 333,
        lineDiscountCents: null,
        lineTotalCents: 999,
      },
      {
        itemNumber: '',
        description: 'Wreath 24in',
        purchaseQty: 1,
        regularPriceCents: null,
        actualPriceCents: 2999,
        lineDiscountCents: null,
        lineTotalCents: 2999,
      },
      {
        itemNumber: '',
        description: 'Ribbon Gold',
        purchaseQty: 2,
        regularPriceCents: null,
        actualPriceCents: 399,
        lineDiscountCents: 100,
        lineTotalCents: null,
      },
    ]);
    expect(readingIsEmpty(r)).toBe(false);
  });
  it('drops a "regular" price that is not higher than the price paid, and bad quantities', () => {
    const r = normalizeReading({ items: [{ description: 'Vase', quantity: -2, unitPrice: 12, regularPrice: 12 }] }, today);
    expect(r.items[0]).toMatchObject({ purchaseQty: 1, regularPriceCents: null, actualPriceCents: 1200 });
  });
});

describe('coupons under an item', () => {
  it('takes the coupon off when the line amount was printed before it, so lines match the subtotal', () => {
    const r = normalizeReading(
      { items: [{ description: 'RIBBON GOLD', quantity: 1, unitPrice: 3.99, discount: 1.6, lineTotal: 3.99 }] },
      today,
    );
    expect(r.items[0]).toMatchObject({ actualPriceCents: 399, lineDiscountCents: 160, lineTotalCents: null });
  });
  it('keeps a printed line amount that already includes the coupon', () => {
    const r = normalizeReading(
      { items: [{ description: 'RIBBON GOLD', quantity: 1, unitPrice: 3.99, discount: 1.6, lineTotal: 2.39 }] },
      today,
    );
    expect(r.items[0]).toMatchObject({ lineTotalCents: 239 });
  });
  it('treats nulls and zeros from the model as nothing printed', () => {
    const r = normalizeReading(
      {
        store: null,
        items: [
          { description: 'WREATH', quantity: null, unitPrice: 29.99, regularPrice: 0, discount: 0, lineTotal: 29.99, itemNumber: null },
        ],
      },
      today,
    );
    expect(r.retailer).toBeNull();
    expect(r.items[0]).toEqual({
      itemNumber: '',
      description: 'Wreath',
      purchaseQty: 1,
      regularPriceCents: null,
      actualPriceCents: 2999,
      lineDiscountCents: null,
      lineTotalCents: 2999,
    });
  });
});

describe('a page added later', async () => {
  const { markDuplicates } = await import('../src/media/receiptReading');
  const existing = [
    { itemNumber: '0457712', description: 'Ribbon Wired Gold', lineTotalCents: 399, actualPriceCents: 399, purchaseQty: 1 },
    { itemNumber: '', description: 'Wreath 24in', lineTotalCents: 2999, actualPriceCents: 2999, purchaseQty: 1 },
  ];
  const line = (o: Partial<import('../src/media/receiptReading').ReadLine>) => ({
    itemNumber: '',
    description: '',
    purchaseQty: 1,
    regularPriceCents: null,
    actualPriceCents: null,
    lineDiscountCents: null,
    lineTotalCents: null,
    ...o,
  });
  it('flags lines already on the receipt by item number, or by description and amount', () => {
    const r = markDuplicates(
      [
        line({ itemNumber: '0457712', description: 'RIBBON GOLD', lineTotalCents: 399 }),
        line({ description: 'WREATH 24IN', lineTotalCents: 2999 }),
        line({ description: 'Wreath 24in', lineTotalCents: 1999 }),
        line({ itemNumber: '3390012', description: 'Pumpkin', lineTotalCents: 598 }),
      ],
      existing,
    );
    expect(r.map((x) => x.duplicate)).toEqual([true, true, false, false]);
  });
  it('one existing line explains only one read line (an item rung up twice stays)', () => {
    const r = markDuplicates([line({ itemNumber: '0457712' }), line({ itemNumber: '0457712' })], existing);
    expect(r.map((x) => x.duplicate)).toEqual([true, false]);
  });
});

describe('retrying refused readings', async () => {
  const { withRetries, isRetryable } = await import('../src/media/readReceipt');
  const refused = new Error('AI: Error fetching from https://x:generateContent: [403 ] Access requires an eligible paid billing account');
  it('retries Google’s intermittent refusals and succeeds when one gets through', async () => {
    let n = 0;
    const r = await withRetries(
      async () => (++n < 4 ? Promise.reject(refused) : 'ok'),
      [1, 1, 1, 1],
      async () => undefined,
    );
    expect([r, n]).toEqual(['ok', 4]);
  });
  it('gives up after the last retry, and never retries a bad request', async () => {
    let n = 0;
    await expect(
      withRetries(
        async () => (n++, Promise.reject(refused)),
        [1, 1],
        async () => undefined,
      ),
    ).rejects.toBe(refused);
    expect(n).toBe(3);
    expect(isRetryable(new Error('AI: ... [400 ] Invalid argument'))).toBe(false);
    expect(isRetryable(new Error('AI: ... [429 ] Resource exhausted'))).toBe(true);
  });
  it('retries a reading Safari cut off ("Fetch is aborted") and explains it if it keeps happening', async () => {
    const { readingFailureReason } = await import('../src/media/readReceipt');
    const aborted = Object.assign(new Error('Fetch is aborted'), { name: 'AbortError' });
    expect(isRetryable(aborted)).toBe(true);
    expect(isRetryable(new Error('Load failed'))).toBe(true);
    let n = 0;
    const out = await withRetries(async () => {
      if (++n < 2) throw aborted;
      return 'read';
    }, [1], async () => {});
    expect(out).toBe('read');
    expect(readingFailureReason(aborted)).toMatch(/cut off/);
    const long = new Error('AI: Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/aa-inventory/locations/global/publishers/google/models/gemini-3.8-flash:generateContent: [400 ] Request contains an invalid argument.');
    expect(readingFailureReason(long)).toBe('[400 ] Request contains an invalid argument.');
    expect(readingFailureReason(new Error('AI: Error fetching from https://x/y:generateContent: [413 ] Too large'))).toMatch(/too large/);
  });
});

describe('Hobby Lobby sale lines (real receipt, Dec 1 2026)', () => {
  // What the reader returned for "104000000 Christmas / Christmas 50% ($19.99 - $10.00)  9.99"
  // and "104000000 Christmas / Christmas 50% ($5.99 - $3.00) / 4 @ 2.99 each  11.96".
  it('does not take an already-applied sale off a second time', () => {
    const r = normalizeReading(
      {
        items: [
          {
            itemNumber: '104000000',
            description: 'Christmas',
            quantity: 1,
            unitPrice: 9.99,
            regularPrice: 19.99,
            discount: 10,
            lineTotal: 9.99,
          },
          {
            itemNumber: '104000000',
            description: 'Christmas',
            quantity: 4,
            unitPrice: 2.99,
            regularPrice: 5.99,
            discount: 3,
            lineTotal: 11.96,
          },
          {
            itemNumber: '104000000',
            description: 'Christmas',
            quantity: 4,
            unitPrice: 2.99,
            regularPrice: 5.99,
            discount: 12,
            lineTotal: 11.96,
          },
          { itemNumber: '106500000', description: 'Floral', quantity: 1, unitPrice: 7.99, lineTotal: 7.99 },
        ],
      },
      today,
    );
    expect(r.items.map((l) => [l.actualPriceCents, l.regularPriceCents, l.lineDiscountCents, l.lineTotalCents])).toEqual([
      [999, 1999, null, 999],
      [299, 599, null, 1196],
      [299, 599, null, 1196],
      [799, null, null, 799],
    ]);
  });
  it('never makes a line negative, whatever comes back', () => {
    const r = normalizeReading(
      { items: [{ description: 'Christmas', quantity: 1, unitPrice: 9.99, discount: 10, lineTotal: 9.99 }] },
      today,
    );
    expect(r.items[0]).toMatchObject({ lineDiscountCents: null, lineTotalCents: 999 });
  });
});

describe('long receipts read in batches', async () => {
  const { mergeBatches, batchRanges } = await import('../src/media/receiptReading');
  const line = (d: string, cents: number) => ({
    itemNumber: '',
    description: d,
    purchaseQty: 1,
    regularPriceCents: null,
    actualPriceCents: cents,
    lineDiscountCents: null,
    lineTotalCents: cents,
  });
  const reading = (items: ReturnType<typeof line>[], extra = {}) => ({
    retailer: null, storeLocation: null, date: null, subtotalCents: null, discountCents: null, taxCents: null, totalCents: null, items, ...extra,
  });
  it('splits evenly: 7 → 4 + 3, 12 → 4 + 4 + 4, 5 → one request', () => {
    expect(batchRanges(7, 5)).toEqual([[0, 4], [4, 7]]);
    expect(batchRanges(12, 5)).toEqual([[0, 4], [4, 8], [8, 12]]);
    expect(batchRanges(5, 5)).toEqual([[0, 5]]);
  });
  it('keeps lines repeated where two batches’ photos overlap once, and takes header from the top and totals from the bottom', () => {
    const a = reading([line('A', 100), line('B', 200), line('C', 300)], { retailer: 'Hobby Lobby', date: '2026-12-01', totalCents: 999 });
    const b = reading([line('B', 200), line('C', 300), line('D', 400)], { totalCents: 1000, taxCents: 60 });
    const { reading: r, seamRepeats } = mergeBatches([a, b]);
    expect(r.items.map((l) => l.description)).toEqual(['A', 'B', 'C', 'D']);
    expect(seamRepeats).toBe(2);
    expect(r.retailer).toBe('Hobby Lobby');
    expect(r.totalCents).toBe(1000);
    expect(r.taxCents).toBe(60);
  });
  it('keeps everything when the batches don’t repeat anything, including the same item rung up twice in one batch', () => {
    const a = reading([line('X', 999), line('X', 999)]);
    const b = reading([line('Y', 100)]);
    const { reading: r, seamRepeats } = mergeBatches([a, b]);
    expect(r.items).toHaveLength(3);
    expect(seamRepeats).toBe(0);
  });
});
