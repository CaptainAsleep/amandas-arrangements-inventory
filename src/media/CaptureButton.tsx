import { useRef, useState, type ReactNode } from 'react';
import { processImage, type ProcessedImage } from './process';

interface Props {
  /** Receives each processed file, one at a time, in the order chosen. */
  onCaptured: (img: ProcessedImage, file: File) => Promise<void> | void;
  label?: ReactNode;
  /** Receipts accept PDFs from online orders as well. */
  allowPdf?: boolean;
  multiple?: boolean;
  className?: string;
  disabled?: boolean;
}

/**
 * Opens the phone camera directly (R19: no camera-roll copy needed) and
 * offers a second button for existing photos or PDFs. Files are processed
 * one at a time to stay inside iOS memory limits.
 */
export function CaptureButton({ onCaptured, label = 'Take photo', allowPdf, multiple, className, disabled }: Props) {
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handle(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const img = await processImage(file);
        await onCaptured(img, file);
      }
    } catch (e) {
      setError((e as Error).message || 'That photo couldn’t be read.');
    } finally {
      setBusy(false);
      if (camera.current) camera.current.value = '';
      if (library.current) library.current.value = '';
    }
  }

  return (
    <div className={`capture ${className ?? ''}`}>
      <div className="capture__buttons">
        <button type="button" className="btn" disabled={disabled || busy} onClick={() => camera.current?.click()}>
          {busy ? 'Preparing photo…' : label}
        </button>
        <button type="button" className="btn btn--quiet" disabled={disabled || busy} onClick={() => library.current?.click()}>
          {allowPdf ? 'Choose photo or PDF' : 'Choose existing'}
        </button>
      </div>
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => void handle(e.target.files)}
      />
      <input
        ref={library}
        type="file"
        accept={allowPdf ? 'image/*,application/pdf' : 'image/*'}
        multiple={multiple}
        hidden
        onChange={(e) => void handle(e.target.files)}
      />
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </div>
  );
}
