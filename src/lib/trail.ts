/**
 * Where Amanda has been, so every back link returns to the last page she was
 * on (Tote → Item → back to the Tote) instead of always to Find or Totes.
 *
 * The trail follows the browser's own history, so the phone's back gesture and
 * the back link agree. It is also kept on the device: when the phone closes the
 * app and it reopens on the same page (see resume.ts), the way back survives.
 */
export interface TrailEntry {
  /** The router's key for this visit. */
  key: string;
  /** Path with search, so Find comes back with the same filters. */
  path: string;
  /** The page's title, once it has shown one. */
  label?: string;
  /** Position in the browser's history, or null when that history is gone (the app was reopened). */
  idx: number | null;
}

export interface Visit {
  key: string;
  path: string;
  idx: number | null;
  action: 'PUSH' | 'REPLACE' | 'POP';
}

const LIMIT = 50;
const pathOnly = (p: string) => p.split('?')[0];

/** The trail after a visit. Recording the same visit twice changes nothing. */
export function recordVisit(trail: TrailEntry[], v: Visit): TrailEntry[] {
  const at = trail.findIndex((e) => e.key === v.key);
  if (at >= 0) return at === trail.length - 1 ? trail : trail.slice(0, at + 1);
  const entry: TrailEntry = { key: v.key, path: v.path, idx: v.idx };
  if (v.action !== 'REPLACE') return [...trail, entry].slice(-LIMIT);
  // The same page under a new address (Find's filters) keeps its title.
  const top = trail.at(-1);
  if (top?.label && pathOnly(top.path) === pathOnly(v.path)) entry.label = top.label;
  return [...trail.slice(0, -1), entry];
}

/** The trail when the app starts: picked up where it was left if it opens on the same page, otherwise new. */
export function startTrail(saved: TrailEntry[], v: Visit): TrailEntry[] {
  // A refresh in the same window: the browser's history is still there.
  if (v.key !== 'default' && saved.some((e) => e.key === v.key)) return recordVisit(saved, v);
  const top = saved.at(-1);
  if (!top || pathOnly(top.path) !== pathOnly(v.path)) return [{ key: v.key, path: v.path, idx: v.idx }];
  return [...saved.slice(0, -1).map((e) => ({ ...e, idx: null })), { ...top, key: v.key, path: v.path, idx: v.idx }];
}

export function labelVisit(trail: TrailEntry[], key: string, label: string): TrailEntry[] {
  return trail.map((e) => (e.key === key && e.label !== label ? { ...e, label } : e));
}

/** The page before this one, and whether the browser's own back gets there. */
export function previousVisit(trail: TrailEntry[], key: string): { entry: TrailEntry; viaHistory: boolean } | null {
  const at = trail.findIndex((e) => e.key === key);
  const entry = trail[at - 1];
  if (at < 1 || !entry) return null;
  const here = trail[at]?.idx ?? null;
  return { entry, viaHistory: entry.idx !== null && here !== null && entry.idx === here - 1 };
}

// ---- The running app's trail ----

const KEY = 'aa-trail';
let current: TrailEntry[] | null = null;

function load(): TrailEntry[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? (saved as TrailEntry[]) : [];
  } catch {
    return [];
  }
}

function store() {
  try {
    const s = JSON.stringify(current ?? []);
    sessionStorage.setItem(KEY, s);
    localStorage.setItem(KEY, s);
  } catch {
    /* storage unavailable: the trail still works until the app closes */
  }
}

export const trail = {
  record(v: Visit) {
    const next = current ? recordVisit(current, v) : startTrail(load(), v);
    if (next === current) return;
    current = next;
    store();
  },
  label(key: string, label: string) {
    current = labelVisit(current ?? [], key, label);
    store();
  },
  previous: (key: string) => previousVisit(current ?? [], key),
  /** Forget the page being left, before replacing it with the one before. */
  drop(key: string) {
    const at = (current ?? []).findIndex((e) => e.key === key);
    if (at >= 0) current = current!.slice(0, at);
  },
};
