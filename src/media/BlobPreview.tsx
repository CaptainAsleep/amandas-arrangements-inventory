import { useEffect, useState } from 'react';

/** A photo just taken but not saved yet. Follows the blob, so a retake replaces what's shown. */
export function BlobPreview({ blob, alt, maxHeight }: { blob: Blob; alt: string; maxHeight?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url ? <img className="hero-photo" src={url} alt={alt} style={{ maxHeight }} /> : null;
}
