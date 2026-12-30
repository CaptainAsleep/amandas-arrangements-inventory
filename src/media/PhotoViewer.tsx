import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { urlFor } from './StoredImage';

interface Props {
  preview?: string | null;
  original?: string | null;
  /** A newer photo still uploading: shown as is, since the stored one is out of date. */
  localUrl?: string | null;
  alt: string;
  onClose: () => void;
}

/**
 * A photo on the whole screen, uncropped. Opens on the 1600px preview and
 * swaps in the original once it has loaded. Tapping the photo zooms in on that
 * spot; tapping again fits it back. Rendered on the body because the photo
 * column is sticky on wide screens, which would trap it under the header.
 */
export function PhotoViewer({ preview, original, localUrl, alt, onClose }: Props) {
  const [stored, setStored] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  /** Width in px while zoomed; null when fitted. */
  const [zoom, setZoom] = useState<number | null>(null);
  const spot = useRef({ x: 0.5, y: 0.5 });
  const stage = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const src = localUrl ?? stored;

  useEffect(() => {
    if (localUrl) return;
    let live = true;
    let sharp = false;
    setFailed(false);
    const quick = preview ?? original;
    if (quick)
      urlFor(quick).then(
        (u) => live && !sharp && setStored(u),
        () => live && !sharp && setFailed(true),
      );
    if (original && original !== quick)
      urlFor(original).then(
        (u) => {
          const full = new Image();
          // Some originals (HEIC) can't be shown by every browser: the preview stays.
          full.onload = () => {
            if (!live) return;
            sharp = true;
            setFailed(false);
            setStored(u);
          };
          full.src = u;
        },
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [preview, original, localUrl]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      opener?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Bring the tapped spot to the middle.
  useLayoutEffect(() => {
    const s = stage.current;
    const i = img.current;
    if (!zoom || !s || !i) return;
    s.scrollLeft = i.offsetLeft + spot.current.x * i.offsetWidth - s.clientWidth / 2;
    s.scrollTop = i.offsetTop + spot.current.y * i.offsetHeight - s.clientHeight / 2;
  }, [zoom]);

  function toggle(e?: MouseEvent<HTMLImageElement>) {
    const i = img.current;
    if (!i?.naturalWidth) return;
    if (zoom) return setZoom(null);
    const box = i.getBoundingClientRect();
    spot.current = e ? { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height } : { x: 0.5, y: 0.5 };
    // One photo pixel per screen pixel, and always clearly closer than fitted.
    setZoom(Math.round(Math.max(box.width * 2.5, i.naturalWidth / (window.devicePixelRatio || 1))));
  }

  return createPortal(
    <div className="viewer viewer--photo" role="dialog" aria-modal="true" aria-label={alt}>
      <div className="viewer__bar">
        <button type="button" ref={closeRef} className="viewer__btn" onClick={onClose} aria-label="Close">
          ✕
        </button>
        <span className="viewer__count">{alt}</span>
        <button type="button" className="viewer__btn" onClick={() => toggle()} disabled={!src}>
          {zoom ? 'Fit' : 'Zoom in'}
        </button>
      </div>
      <div ref={stage} className={`viewer__stage ${zoom ? 'viewer__stage--full' : ''}`}>
        {src ? (
          <img ref={img} src={src} alt={alt} onClick={toggle} style={zoom ? { width: zoom, height: 'auto' } : undefined} />
        ) : (
          <p className="viewer__loading">{failed ? 'This photo couldn’t be loaded.' : 'Loading…'}</p>
        )}
      </div>
    </div>,
    document.body,
  );
}
