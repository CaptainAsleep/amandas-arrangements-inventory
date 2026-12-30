import { useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { processImage, type ProcessedImage } from './process';
import { PhotoViewer } from './PhotoViewer';
import { StoredImage } from './StoredImage';

/**
 * A record's reference photo with one quiet "Change photo" control on the
 * image. The input has no camera-only setting, so iPhone offers its own menu
 * (Take Photo / Photo Library / Choose File): one button, every option.
 * Tapping the photo itself opens it full screen (Amanda, Dec 30).
 * Cataloging flows keep the direct camera button for speed.
 */
export function PhotoBlock({
  path,
  original,
  localUrl,
  alt,
  canEdit,
  onCaptured,
  emptyLabel = 'Add photo',
  caption,
  changeLabel = 'Change photo',
  multiple,
}: {
  path?: string | null;
  /** The untouched photo, for the full-screen view. */
  original?: string | null;
  localUrl?: string | null;
  alt: string;
  canEdit: boolean;
  onCaptured: (img: ProcessedImage) => Promise<void> | void;
  emptyLabel?: string;
  caption?: string;
  changeLabel?: string;
  /** Several can be chosen from the library at once; each is captured in order. */
  multiple?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const has = Boolean(path || localUrl);

  async function handle(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const f of files) await onCaptured(await processImage(f));
    } catch (e) {
      setError((e as Error).message || 'That photo couldn’t be read.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <figure className="photo-block">
      {has ? (
        <button type="button" className="photo-block__open" onClick={() => setViewing(true)} aria-label={`See ${alt} full size`}>
          <StoredImage className="photo-block__img" path={path} localUrl={localUrl} alt={alt} />
        </button>
      ) : canEdit ? (
        <button type="button" className="photo-block__empty" onClick={() => input.current?.click()} disabled={busy}>
          <Icon name="camera" size={34} />
          <span>{busy ? 'Preparing…' : emptyLabel}</span>
        </button>
      ) : (
        <div className="photo-block__empty" role="img" aria-label="No photo">
          <Icon name="image" size={34} />
          <span>No photo</span>
        </div>
      )}
      {has && canEdit && (
        <button type="button" className="photo-block__change" onClick={() => input.current?.click()} disabled={busy}>
          <Icon name="camera" size={18} /> {busy ? 'Preparing…' : changeLabel}
        </button>
      )}
      {caption && has && <figcaption>{caption}</figcaption>}
      {error && <p className="form-error">{error}</p>}
      {viewing && has && <PhotoViewer preview={path} original={original} localUrl={localUrl} alt={alt} onClose={() => setViewing(false)} />}
      <input ref={input} type="file" accept="image/*" multiple={multiple} hidden onChange={(e) => void handle(e.target.files)} />
    </figure>
  );
}
