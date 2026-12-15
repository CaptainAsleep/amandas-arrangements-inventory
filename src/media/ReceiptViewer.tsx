import { useEffect, useRef, useState } from 'react';
import { getDownloadURL, ref } from 'firebase/storage';
import { getFirebase } from '../lib/firebase';
import type { StoredPhoto } from './queue';

interface Props {
  files: StoredPhoto[];
  startId: string;
  /** Present for editors: removes the page shown. */
  onDelete?: (f: StoredPhoto) => Promise<void>;
  onClose: () => void;
}

function useUrl(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    const fb = getFirebase();
    if (fb && path)
      void getDownloadURL(ref(fb.storage, path)).then(
        (u) => live && setUrl(u),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [path]);
  return url;
}

/**
 * Full-screen view of a receipt's pages (R01). Opens on the 1600px preview for
 * speed; "Full size" swaps in the original for reading small print, scrollable
 * in both directions. PDFs open in the browser's own viewer.
 */
export function ReceiptViewer({ files, startId, onDelete, onClose }: Props) {
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      files.findIndex((f) => f.id === startId),
    ),
  );
  const [full, setFull] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const f = files[Math.min(index, files.length - 1)];
  const isPdf = f?.contentType === 'application/pdf';
  const original = useUrl(f?.original);
  const preview = useUrl(isPdf ? null : (f?.preview ?? f?.original));
  const src = full ? (original ?? preview) : preview;

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(files.length - 1, i + 1));
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [files.length, onClose]);

  useEffect(() => {
    setFull(false);
    setConfirming(false);
    setError(null);
  }, [index]);

  // The last page was deleted.
  useEffect(() => {
    if (!files.length) onClose();
  }, [files.length, onClose]);

  if (!f) return null;

  async function remove() {
    if (!onDelete || !f) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(f);
      setConfirming(false);
      setIndex((i) => Math.max(0, Math.min(i, files.length - 2)));
    } catch (e) {
      setError((e as Error).message || 'Couldn’t delete this page.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label="Receipt photo">
      <div className="viewer__bar">
        <button ref={closeRef} className="viewer__btn" onClick={onClose} aria-label="Close">
          ✕
        </button>
        <span className="viewer__count">{files.length > 1 ? `Page ${index + 1} of ${files.length}` : 'Receipt'}</span>
        {!isPdf ? (
          <button className="viewer__btn" onClick={() => setFull((v) => !v)} aria-pressed={full}>
            {full ? 'Fit' : 'Full size'}
          </button>
        ) : (
          <span />
        )}
      </div>

      <div className={`viewer__stage ${full ? 'viewer__stage--full' : ''}`}>
        {isPdf ? (
          <div className="viewer__pdf">
            <p>PDF receipt</p>
            {original ? (
              <a className="btn" href={original} target="_blank" rel="noreferrer">
                Open the PDF
              </a>
            ) : (
              <p className="muted">Loading…</p>
            )}
          </div>
        ) : src ? (
          <img src={src} alt={`Receipt page ${index + 1}`} />
        ) : (
          <p className="viewer__loading">Loading…</p>
        )}
        {files.length > 1 && index > 0 && (
          <button className="viewer__nav viewer__nav--prev" onClick={() => setIndex(index - 1)} aria-label="Previous page">
            ‹
          </button>
        )}
        {files.length > 1 && index < files.length - 1 && (
          <button className="viewer__nav viewer__nav--next" onClick={() => setIndex(index + 1)} aria-label="Next page">
            ›
          </button>
        )}
      </div>

      <div className="viewer__foot">
        {confirming ? (
          <>
            <span>Delete this {isPdf ? 'PDF' : 'photo'}? This can’t be undone.</span>
            <div className="viewer__actions">
              <button className="viewer__btn" disabled={busy} onClick={() => setConfirming(false)}>
                Keep it
              </button>
              <button className="viewer__btn viewer__btn--danger" disabled={busy} onClick={() => void remove()}>
                {busy ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </>
        ) : (
          <div className="viewer__actions">
            {original && !isPdf && (
              <a className="viewer__btn" href={original} target="_blank" rel="noreferrer">
                Open original
              </a>
            )}
            {onDelete && (
              <button className="viewer__btn viewer__btn--danger" onClick={() => setConfirming(true)}>
                Delete {isPdf ? 'PDF' : 'photo'}
              </button>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="viewer__error">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
