import { useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { processImage, type ProcessedImage } from './process';

/**
 * Small "add" tile for collections of photos (receipt pages, reserve
 * containers). One tap: iPhone offers camera, library or files itself.
 */
export function AddPhotoTile({ label, allowPdf, onCaptured, className }: { label: string; allowPdf?: boolean; onCaptured: (img: ProcessedImage) => Promise<void> | void; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function handle(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const f of Array.from(files)) await onCaptured(await processImage(f));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }
  return (
    <>
      <button type="button" className={`file-add ${className ?? ''}`} onClick={() => input.current?.click()} disabled={busy}>
        <Icon name={busy ? 'image' : 'camera'} size={24} />
        <span>{busy ? 'Preparing…' : label}</span>
      </button>
      <input ref={input} type="file" accept={allowPdf ? 'image/*,application/pdf' : 'image/*'} multiple hidden onChange={(e) => void handle(e.target.files)} />
    </>
  );
}
