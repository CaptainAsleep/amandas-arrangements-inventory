import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * Bottom sheet on phones, centered panel on wider screens. Esc and backdrop close it.
 * Sheets can stack (e.g. "+ New arrangement" over a receipt placement): Esc
 * closes only the top one, and the page stays locked until the last closes.
 */
export function Sheet({ title, open, onClose, children, footer }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const isTop = () => {
      const all = document.querySelectorAll('.sheet-backdrop');
      return all[all.length - 1] === panel.current?.parentElement;
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && isTop() && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      // Still another sheet open underneath? Keep the page locked.
      if (document.querySelectorAll('.sheet-backdrop').length <= 1) document.body.style.overflow = '';
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} ref={panel} tabIndex={-1}>
        <header className="sheet__head">
          <h2>{title}</h2>
          <button className="sheet__close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <div className="sheet__body">{children}</div>
        {footer && <footer className="sheet__foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
