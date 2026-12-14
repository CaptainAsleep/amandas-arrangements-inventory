import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { deleteObject, ref } from 'firebase/storage';
import { useAuth } from '../lib/auth';
import { getFirebase } from '../lib/firebase';
import { CaptureButton } from '../media/CaptureButton';
import { StoredImage } from '../media/StoredImage';
import { useUploads } from '../media/UploadsProvider';
import { formatBytes } from '../media/sizing';
import type { ProcessedImage } from '../media/process';
import type { StoredPhoto } from '../media/queue';

const TEST_ID = '_photo-check';
const target = { kind: 'location' as const, docId: TEST_ID };

interface Result {
  name: string;
  img: ProcessedImage;
  previewUrl: string | null;
}

/**
 * Diagnostic page for M2: proves capture, processing, local queueing,
 * upload and read-back on the actual phone. Uses one throwaway record
 * (locations/_photo-check) that "Remove test photos" deletes.
 */
export function PhotoCheck() {
  const { canEdit } = useAuth();
  const { queue, summary } = useUploads();
  const fb = getFirebase();
  const [result, setResult] = useState<Result | null>(null);
  const [saved, setSaved] = useState<{ photo?: StoredPhoto; replacedPhotos?: StoredPhoto[] } | null>(null);
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, []);

  useEffect(() => {
    if (!fb) return;
    return onSnapshot(
      doc(fb.db, 'locations', TEST_ID),
      (s) => setSaved(s.exists() ? (s.data() as typeof saved) : null),
      () => setSaved(null),
    );
  }, [fb]);

  useEffect(() => {
    if (!queue) return;
    void queue.localPreviewFor(target).then(setLocalUrl);
  }, [queue, summary]);

  async function onCaptured(img: ProcessedImage, file: File) {
    if (result?.previewUrl) URL.revokeObjectURL(result.previewUrl);
    setResult({ name: file.name, img, previewUrl: img.preview ? URL.createObjectURL(img.preview) : null });
    setMessage(null);
  }

  async function save() {
    if (!fb || !queue || !result) return;
    try {
      await setDoc(doc(fb.db, 'locations', TEST_ID), { kind: 'test', label: 'Photo check', updatedAt: serverTimestamp() }, { merge: true });
      await queue.enqueue(target, result.img, 'replace');
      const s = await queue.summary();
      setMessage(
        s.durable
          ? 'Saved on this device. Uploading now; if the app closes, it finishes next time.'
          : 'This device wouldn’t keep the photo in its storage, so it is held in memory: keep the app open until it finishes.',
      );
    } catch (e) {
      setMessage(`Couldn’t save the photo: ${(e as Error).message}`);
    }
  }

  async function cleanUp() {
    if (!fb || !saved) return;
    const photos = [saved.photo, ...(saved.replacedPhotos ?? [])].filter(Boolean) as StoredPhoto[];
    for (const p of photos) {
      for (const path of [p.original, p.preview, p.thumb]) {
        if (path) await deleteObject(ref(fb.storage, path)).catch(() => undefined);
      }
    }
    await deleteDoc(doc(fb.db, 'locations', TEST_ID));
    setMessage('Test photos removed.');
  }

  const img = result?.img;
  return (
    <section>
      <p className="eyebrow">
        <Link to="/settings">Settings</Link> · Photo check
      </p>
      <h1>Photo check</h1>
      <p className="muted">
        Take a photo the way you would while cataloging. This checks the camera, how the photo is prepared and, if you
        save it, that it reaches storage and comes back.
      </p>

      <CaptureButton onCaptured={onCaptured} label="Take a test photo" />

      {img && (
        <div className="check-card">
          <h2>Prepared on this device</h2>
          <dl className="facts">
            <dt>Original</dt>
            <dd>
              {img.width && img.height ? `${img.width} × ${img.height}` : 'size unknown'} · {formatBytes(img.original.size)} ·{' '}
              {img.contentType}
            </dd>
            <dt>Detail view</dt>
            <dd>{img.preview ? formatBytes(img.preview.size) : '—'}</dd>
            <dt>Browsing size</dt>
            <dd>{img.thumb ? formatBytes(img.thumb.size) : '—'}</dd>
            <dt>Time</dt>
            <dd>{(img.ms / 1000).toFixed(1)} s</dd>
            {img.note && (
              <>
                <dt>Note</dt>
                <dd>{img.note}</dd>
              </>
            )}
          </dl>
          {result?.previewUrl && <img className="check-preview" src={result.previewUrl} alt="Prepared detail view" />}
          {canEdit ? (
            <button className="btn" onClick={() => void save()} disabled={!queue}>
              Save test photo
            </button>
          ) : (
            <p className="muted">Saving is for editors; viewers can check the camera and preparation.</p>
          )}
        </div>
      )}

      {message && <p role="status">{message}</p>}

      <div className="check-card">
        <h2>Saving</h2>
        <dl className="facts">
          <dt>Waiting or uploading</dt>
          <dd>{summary.pending + summary.uploading}</dd>
          <dt>Will retry</dt>
          <dd>{summary.failed}</dd>
          <dt>Can’t save</dt>
          <dd>{summary.blocked}</dd>
          <dt>Kept if the app closes</dt>
          <dd>{summary.durable ? 'yes' : 'no: keep the app open while saving'}</dd>
          <dt>Protected from cleanup</dt>
          <dd>{persisted === null ? 'unknown' : persisted ? 'yes' : 'no (add to Home Screen)'}</dd>
        </dl>
        {summary.items
          .filter((i) => i.state === 'failed' || i.state === 'blocked')
          .map((i) => (
            <p key={i.id} className="form-error">
              {i.error}{' '}
              <button className="link-button" onClick={() => void queue?.retry(i.id)}>
                Try again
              </button>
            </p>
          ))}
      </div>

      {(saved?.photo || localUrl) && (
        <div className="check-card">
          <h2>{saved?.photo && !localUrl ? 'Saved and read back from storage' : 'Uploading…'}</h2>
          <StoredImage className="check-preview" path={saved?.photo?.preview} localUrl={localUrl} alt="Saved test photo" />
          {saved?.photo && (
            <p className="muted">
              Original kept at full size ({formatBytes(saved.photo.bytes)}). Replaced photos hidden: {saved.replacedPhotos?.length ?? 0}.
            </p>
          )}
          {canEdit && saved && (
            <button className="btn btn--quiet" onClick={() => void cleanUp()}>
              Remove test photos
            </button>
          )}
        </div>
      )}
    </section>
  );
}
