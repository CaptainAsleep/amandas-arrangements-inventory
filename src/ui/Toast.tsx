import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';

/**
 * Short confirmations that never need a tap (Dec 15): the sheet closes, Amanda is
 * back on her checklist, and the toast says what happened, then fades on its own.
 * An optional link lets her follow up (e.g. a tote photo) without being stopped.
 */
export type ToastMessage = { text: string; link?: { to: string; label: string } };

const SHOW_MS = 4000;
const SHOW_WITH_LINK_MS = 6000;

const ToastContext = createContext<(t: ToastMessage) => void>(() => undefined);

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<(ToastMessage & { id: number }) | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const nextId = useRef(0);

  const dismiss = useCallback(() => {
    window.clearTimeout(timer.current);
    setToast(null);
  }, []);

  const show = useCallback((t: ToastMessage) => {
    window.clearTimeout(timer.current);
    setToast({ ...t, id: ++nextId.current });
    timer.current = window.setTimeout(() => setToast(null), t.link ? SHOW_WITH_LINK_MS : SHOW_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast &&
        createPortal(
          <div key={toast.id} className="toast" role="status" aria-live="polite" onClick={(e) => e.target === e.currentTarget && dismiss()}>
            <span className="toast__text" onClick={dismiss}>
              {toast.text}
            </span>
            {toast.link && (
              <Link className="toast__link" to={toast.link.to} onClick={dismiss}>
                {toast.link.label}
              </Link>
            )}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}
