/**
 * R10: quick switching between the totes Amanda has open right now.
 * A per-device convenience, so it lives in this browser's storage.
 */
const KEY = 'aa-open-totes';
const MAX = 8;

export function readOpenTotes(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function write(ids: string[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids.slice(0, MAX)));
  } catch {
    /* storage unavailable: the tray just won't persist */
  }
}

export function openTote(id: string): string[] {
  const next = [id, ...readOpenTotes().filter((x) => x !== id)];
  write(next);
  return next.slice(0, MAX);
}

export function closeTote(id: string): string[] {
  const next = readOpenTotes().filter((x) => x !== id);
  write(next);
  return next;
}
