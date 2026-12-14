/**
 * R02: after an interruption (a call, the app closed, the phone locked),
 * opening the app returns to the screen Amanda was on, such as a receipt
 * checklist half done. Per device, so it lives in this browser's storage.
 */
const KEY = 'aa-last-route';
const RESUMABLE = /^\/(receipts|totes|staging|reserve|items)\//;

export function rememberRoute(path: string): void {
  try {
    if (RESUMABLE.test(path)) localStorage.setItem(KEY, path);
    else if (path !== '/') localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}

export function lastRoute(): string {
  try {
    return localStorage.getItem(KEY) ?? '/find';
  } catch {
    return '/find';
  }
}
