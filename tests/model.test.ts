import { describe, expect, it } from 'vitest';
import { mergedFieldValue, missingForComplete, nextToteCode, normalizeToteCode, photoIsFresh, photoReminderReason, placeDescendants, placePath, provenanceLines, toteCodeProblem } from '../src/data/model';

describe('places', () => {
  const places = [
    { id: 'u', name: 'Storage unit', parentId: null, sort: 0 },
    { id: 'w', name: 'Back wall', parentId: 'u', sort: 0 },
    { id: 's2', name: 'Shelf 2', parentId: 'w', sort: 0 },
  ];
  const map = new Map(places.map((p) => [p.id, p]));
  it('builds a readable path at any depth (answer 5)', () => {
    expect(placePath(map, 's2')).toBe('Storage unit › Back wall › Shelf 2');
    expect(placePath(map, null)).toBe('');
  });
  it('finds everything under a place', () => {
    expect([...placeDescendants(places, 'u')].sort()).toEqual(['s2', 'u', 'w']);
  });
});

describe('tote numbers', () => {
  it('are sequential and zero-padded', () => {
    expect(nextToteCode([])).toBe('001');
    expect(nextToteCode([{ kind: 'tote', code: '001' }, { kind: 'tote', code: '009' }, { kind: 'staging', code: '' }])).toBe('010');
  });
});

describe('photo reminder (R11a)', () => {
  const photo = { id: 'x' } as never;
  it('fires when fullness moves a step, e.g. full → three-quarters', () => {
    expect(photoReminderReason({ photo, fullness: 3, photoFullness: 5, changesSincePhoto: 1 })).toMatch(/full in the photo/);
  });
  it('fires after several smaller changes', () => {
    expect(photoReminderReason({ photo, fullness: 5, photoFullness: 5, changesSincePhoto: 5 })).toMatch(/5 changes/);
  });
  it('stays quiet for small changes', () => {
    expect(photoReminderReason({ photo, fullness: 5, photoFullness: 5, changesSincePhoto: 2 })).toBeNull();
  });
  it('a photo just taken, with nothing added or removed since, is fresh; an old one or a changed tote is not (Dec 28)', () => {
    const now = Date.parse('2026-12-28T20:00:00Z');
    const taken = { id: 'x', takenAt: '2026-12-28T19:50:00Z' } as never;
    expect(photoIsFresh({ photo: taken, changesSincePhoto: 0 }, now)).toBe(true);
    expect(photoIsFresh({ photo: taken, changesSincePhoto: 1 }, now)).toBe(false);
    const old = { id: 'x', takenAt: '2026-12-20T19:50:00Z' } as never;
    expect(photoIsFresh({ photo: old, changesSincePhoto: 0 }, now)).toBe(false);
    expect(photoIsFresh({ photo: old, photoConfirmedAt: '2026-12-28T19:55:00Z', changesSincePhoto: 0 }, now)).toBe(true);
    expect(photoIsFresh({ changesSincePhoto: 0 }, now)).toBe(false);
  });
  it('asks for a first photo', () => {
    expect(photoReminderReason({ fullness: 2 })).toMatch(/no photo/);
  });
});

describe('drafts (R05)', () => {
  it('lists what a product still needs', () => {
    expect(missingForComplete({ name: 'Holly', categoryId: null, colors: ['bright-red'], seasons: [], holidays: ['christmas'] })).toEqual(['category', 'photo']);
  });
});

describe('merging word-list terms (clarification 4)', () => {
  it('repoints multi-value fields and collapses duplicates', () => {
    expect(mergedFieldValue({ colors: ['yellow', 'gold', 'red'] }, 'colors', 'yellow', 'gold')).toEqual([{ field: 'colors', value: ['gold', 'red'] }]);
  });
  it('repoints single-value fields', () => {
    expect(mergedFieldValue({ packingGroupId: 'xmas' }, 'packingGroups', 'xmas', 'christmas-only')).toEqual([{ field: 'packingGroupId', value: 'christmas-only' }]);
  });
  it('leaves records that never used the term', () => {
    expect(mergedFieldValue({ colors: ['red'] }, 'colors', 'yellow', 'gold')).toEqual([]);
  });
});

describe('renaming a tote (Dec 20)', () => {
  const locs = [
    { id: 'tote-001', kind: 'tote' as const, code: '001' },
    { id: 'tote-002', kind: 'tote' as const, code: '002' },
  ];
  it('accepts her own code, upper-cased', () => {
    expect(normalizeToteCode(' cw01 ')).toBe('CW01');
    expect(normalizeToteCode('Tote CW01')).toBe('CW01');
    expect(toteCodeProblem('CW01', locs, 'tote-002')).toBeNull();
  });
  it('refuses a name another tote has, odd characters, or blank', () => {
    expect(toteCodeProblem('001', locs, 'tote-002')).toMatch(/already/);
    expect(toteCodeProblem('CW/01', locs, 'tote-002')).toMatch(/letters/);
    expect(toteCodeProblem('', locs, 'tote-002')).toMatch(/name/);
  });
  it('keeps numbering past custom names', () => {
    expect(nextToteCode([...locs, { kind: 'tote', code: 'CW01' }])).toBe('003');
  });
});

describe('what already-owned pieces carry', () => {
  it('sums lots by source and price', () => {
    expect(
      provenanceLines([
        { units: 6, source: 'receipt', cost: { state: 'documented', unitCents: 249 } },
        { units: 4, source: 'receipt', cost: { state: 'documented', unitCents: 249 } },
        { units: 2, source: 'gift', cost: { state: 'zero' } },
        { units: 0, source: 'unknown', cost: { state: 'unknown' } },
      ]),
    ).toEqual(['10 from receipts at $2.49 each', '2 gifts, no cost']);
  });
});

describe('tote numbers after a rename', () => {
  it('counts the number in a renamed tote’s id', () => {
    expect(nextToteCode([{ kind: 'tote', code: '001', id: 'tote-001' }, { kind: 'tote', code: 'CW01', id: 'tote-002' }])).toBe('003');
  });
});
