import { useEffect, useState } from 'react';
import { useInventory } from '../data/InventoryProvider';
import { totePhotos, type Location } from '../data/model';
import { removeTotePhoto } from '../data/ops';
import { formatDateTime } from '../lib/format';
import { StoredImage } from '../media/StoredImage';
import { Sheet } from '../ui/Sheet';

/**
 * Every photo of a tote, newest first (Michael, Dec 29): one per layer as it
 * fills, so the middle can be seen without unpacking it. `uploading` is true
 * while a newer photo is on its way up, when the saved one is already "earlier".
 */
export function TotePhotos({ tote, canEdit, uploading }: { tote: Location; canEdit: boolean; uploading: boolean }) {
  const photos = totePhotos(tote);
  const [openId, setOpenId] = useState<string | null>(null);
  if (!photos.length || (photos.length === 1 && !uploading)) return null;
  const at = photos.findIndex((p) => p.id === openId);
  return (
    <div className="layers">
      <h3 className="sub-group">Photos as it filled · newest first</h3>
      <ul className="layers__list">
        {photos.map((p, i) => (
          <li key={p.id}>
            <button type="button" className="layers__item" onClick={() => setOpenId(p.id)} aria-label={`Open photo from ${formatDateTime(p.takenAt)}`}>
              <StoredImage path={p.thumb ?? p.preview ?? p.original} alt="" />
              <span>{i === 0 && !uploading ? 'Latest' : formatDateTime(p.takenAt)}</span>
            </button>
          </li>
        ))}
      </ul>
      {at >= 0 && <PhotoSheet tote={tote} at={at} canEdit={canEdit} onGo={(i) => setOpenId(photos[i]!.id)} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function PhotoSheet({ tote, at, canEdit, onGo, onClose }: { tote: Location; at: number; canEdit: boolean; onGo: (i: number) => void; onClose: () => void }) {
  const { db } = useInventory();
  const photos = totePhotos(tote);
  const photo = photos[at]!;
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setSure(false), [photo.id]);

  async function remove() {
    if (!db) return;
    if (!sure) return setSure(true);
    try {
      await removeTotePhoto(db, tote.id, photo.id);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Sheet
      title={`Tote ${tote.code} · ${at + 1} of ${photos.length}`}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" disabled={at === 0} onClick={() => onGo(at - 1)}>
            ‹ Newer
          </button>
          <button className="btn btn--quiet" disabled={at === photos.length - 1} onClick={() => onGo(at + 1)}>
            Earlier ›
          </button>
        </>
      }
    >
      <StoredImage key={photo.id} className="layers__full" path={photo.preview ?? photo.original} alt={`Tote ${tote.code}, ${formatDateTime(photo.takenAt)}`} />
      <p className="muted" style={{ margin: 0 }}>
        {formatDateTime(photo.takenAt)}
        {canEdit && (
          <>
            {' · '}
            <button className="link-button" onClick={() => void remove()}>
              {sure ? 'Tap again to remove it' : 'Remove this photo'}
            </button>
          </>
        )}
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </Sheet>
  );
}
