import { describe, expect, it } from 'vitest';
import { labelVisit, previousVisit, recordVisit, startTrail, type TrailEntry, type Visit } from '../src/lib/trail';

const visit = (key: string, path: string, idx: number, action: Visit['action'] = 'PUSH'): Visit => ({ key, path, idx, action });
const walk = (first: Visit, ...rest: Visit[]) => rest.reduce(recordVisit, startTrail([], first));
const back = (t: TrailEntry[]) => previousVisit(t, t.at(-1)!.key);

describe('back goes to the last page visited', () => {
  it('item opened from a tote returns to the tote, then to Totes', () => {
    let t = walk(visit('a', '/totes', 0), visit('b', '/totes/CW01', 1), visit('c', '/items/x', 2));
    t = labelVisit(t, 'b', 'Tote CW01');
    expect(back(t)).toMatchObject({ entry: { path: '/totes/CW01', label: 'Tote CW01' }, viaHistory: true });
    t = recordVisit(t, visit('b', '/totes/CW01', 1, 'POP'));
    expect(back(t)?.entry.path).toBe('/totes');
  });

  it('item opened from Find returns to Find with its filters', () => {
    let t = labelVisit(walk(visit('a', '/find', 0)), 'a', 'Find');
    t = recordVisit(t, visit('a2', '/find?q=berry', 0, 'REPLACE'));
    t = recordVisit(t, visit('b', '/items/x', 1));
    expect(back(t)?.entry).toMatchObject({ path: '/find?q=berry', label: 'Find' });
  });

  it('recording a visit twice changes nothing', () => {
    const t = walk(visit('a', '/find', 0), visit('b', '/items/x', 1));
    expect(recordVisit(t, visit('b', '/items/x', 1))).toBe(t);
  });

  it('has nowhere to go from the first page', () => {
    expect(back(walk(visit('default', '/items/x', 0, 'POP')))).toBeNull();
  });

  it('survives the phone closing the app, without relying on lost history', () => {
    const saved = walk(visit('a', '/totes/CW01', 4), visit('b', '/items/x', 5));
    const t = startTrail(saved, visit('new', '/items/x', 0, 'REPLACE'));
    expect(back(t)).toMatchObject({ entry: { path: '/totes/CW01' }, viaHistory: false });
  });

  it('a refresh keeps using the browser history', () => {
    const saved = walk(visit('a', '/totes/CW01', 4), visit('b', '/items/x', 5));
    expect(back(startTrail(saved, visit('b', '/items/x', 5, 'POP')))?.viaHistory).toBe(true);
  });

  it('starts fresh when the app opens on a different page', () => {
    const saved = walk(visit('a', '/totes/CW01', 0), visit('b', '/items/x', 1));
    expect(back(startTrail(saved, visit('default', '/items/y', 0, 'POP')))).toBeNull();
  });
});
