import { useRegisterSW } from 'virtual:pwa-register/react';

/** Re-check for a new deploy while the app stays open; coming back to the app is the usual trigger. */
const PERIODIC_CHECK_MS = 30 * 60 * 1000;

/**
 * "A new version is ready · Refresh", as in Atlas. The service worker is in
 * prompt mode, so a deploy never reloads the page by itself (that would cut
 * off a receipt being read or a sheet half filled in). It only reloads when
 * Amanda taps Refresh.
 */
export function UpdateToast() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    immediate: true,
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      const check = () => {
        if (navigator.onLine) registration.update().catch(() => undefined);
      };
      setInterval(check, PERIODIC_CHECK_MS);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
      window.addEventListener('focus', check);
    },
  });

  if (!needRefresh) return null;
  return (
    <div className="update-toast" role="status">
      <span>A new version of the app is ready.</span>
      <button className="btn update-toast__btn" onClick={() => void updateServiceWorker(true)}>
        Refresh
      </button>
    </div>
  );
}
