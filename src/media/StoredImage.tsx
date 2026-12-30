import { useEffect, useState } from 'react';
import { getDownloadURL, ref } from 'firebase/storage';
import { getFirebase } from '../lib/firebase';
import { Icon } from '../components/Icon';

const urlCache = new Map<string, Promise<string>>();

export function urlFor(path: string): Promise<string> {
  const fb = getFirebase();
  if (!fb) return Promise.reject(new Error('Not connected'));
  let p = urlCache.get(path);
  if (!p) {
    p = getDownloadURL(ref(fb.storage, path));
    p.catch(() => urlCache.delete(path));
    urlCache.set(path, p);
  }
  return p;
}

interface Props {
  path: string | null | undefined;
  /** Shown while a newer photo is still uploading. */
  localUrl?: string | null;
  alt: string;
  className?: string;
  width?: number;
  height?: number;
}

/** Shows a stored photo (members only: Storage rules check the request). */
export function StoredImage({ path, localUrl, alt, className, width, height }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    if (!path) {
      setUrl(null);
      return;
    }
    urlFor(path).then(
      (u) => live && setUrl(u),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [path]);

  const src = localUrl ?? url;
  if (!src) {
    return (
      <div className={`img-placeholder ${className ?? ''}`} style={{ width, height }} role="img" aria-label={failed ? 'Photo unavailable' : path ? alt : 'No photo'}>
        {!path || failed ? <Icon name="image" size={22} /> : null}
      </div>
    );
  }
  return <img className={className} src={src} alt={alt} width={width} height={height} loading="lazy" decoding="async" />;
}
