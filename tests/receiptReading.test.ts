import { describe, expect, it } from 'vitest';
import { normalizeDate, normalizeReading, readingIsEmpty, tidyName, toCents } from '../src/media/receiptReading';

const today = new Date(2026, 11, 14);

describe('reading a receipt (R01c)', () => {
  it('normalizes a typical reading', () => {
    expect(normalizeReading({ store: 'HOBBY LOBBY', location: 'OKEMOS, MI', date: '12/10/2026', subtotal: 43.97, tax: '2.64', total: '$46.61' }, today)).toEqual({
      retailer: 'Hobby Lobby',
      storeLocation: 'Okemos, MI',
      date: '2026-12-10',
      subtotalCents: 4397,
      discountCents: null,
      taxCents: 264,
      totalCents: 4661,
    });
  });
  it('keeps mixed-case names as printed', () => {
    expect(tidyName("Michaels")).toBe('Michaels');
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
