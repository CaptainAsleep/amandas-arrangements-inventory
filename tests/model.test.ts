import { describe, expect, it } from 'vitest';
import { mergedFieldValue, missingForComplete, nextToteCode, photoReminderReason, placeDescendants, placePath } from '../src/data/model';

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
