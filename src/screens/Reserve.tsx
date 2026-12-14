import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { locationName, placePath, type Reserve as ReserveDoc } from '../data/model';
import { createReserve, updateReserve } from '../data/ops';
import { useAuth } from '../lib/auth';
import { AddPhotoTile } from '../media/AddPhotoTile';
import { PageHeader } from '../ui/PageHeader';
import { StoredImage } from '../media/StoredImage';
import { useUploads } from '../media/UploadsProvider';
import { Empty, Field } from '../ui/controls';

/**
 * Designer's Reserve (clarification 3): a visual reference only. Each
 * container has a place, any number of photos and notes. No contents,
 * counts, values or history.
 */
export function ReserveList() {
  const { db, ready, reserves } = useInventory();
  const { canEdit } = useAuth();
  const navigate = useNavigate();
  const whereText = useWhereText();

  async function add() {
    if (!db) return;
    const id = await createReserve(db, { name: `Reserve ${reserves.length + 1}`, notes: '', where: null });
    navigate(`/reserve/${id}`);
  }

  return (
    <section>
      <PageHeader
        back={{ to: '/totes', label: 'Totes' }}
        title="Designer’s Reserve"
        subtitle="A visual reference for loose and salvaged materials."
        actions={
          canEdit && (
            <button className="btn btn--small" onClick={() => void add()}>
              New container
            </button>
          )
        }
      />
      {!ready ? (
        <p className="muted">Loading…</p>
      ) : reserves.length ? (
        <div className="grid-cards">
          {[...reserves]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((r) => (
              <Link key={r.id} to={`/reserve/${r.id}`} className="card">
                <StoredImage path={r.photos?.[0]?.thumb} alt="" />
                <span className="card__title">{r.name}</span>
                <span className="card__meta">{whereText(r) || 'Place not set'}</span>
                <span className="card__meta">{r.photos?.length ?? 0} photo{r.photos?.length === 1 ? '' : 's'}</span>
              </Link>
            ))}
        </div>
      ) : (
        <Empty>No reserve containers yet. Make one for each bag or box of loose material.</Empty>
      )}
    </section>
  );
}

function useWhereText() {
  const { locationById, placeById } = useInventory();
  return (r: ReserveDoc) => {
    if (!r.where) return '';
    if (r.where.kind === 'place') return placePath(placeById, r.where.id);
    const l = locationById.get(r.where.id);
    return l ? locationName(l) : '';
  };
}

export function ReservePage() {
  const { id } = useParams();
  const { db, ready, reserves, locations, places, placeById } = useInventory();
  const { canEdit } = useAuth();
  const { queue, summary } = useUploads();
  const r = reserves.find((x) => x.id === id);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const whereText = useWhereText();

  useEffect(() => {
    if (r) {
      setName(r.name);
      setNotes(r.notes);
    }
    // only when switching containers
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r?.id]);

  useEffect(() => {
    if (queue && id) void queue.localPreviewFor({ kind: 'reserve', docId: id }).then(setPending);
  }, [queue, summary, id]);

  if (!ready) return <p className="muted">Loading…</p>;
  if (!r || !db) return <p>Not found. <Link to="/reserve">Back</Link></p>;

  const whereValue = r.where ? `${r.where.kind}:${r.where.id}` : '';
  const saveText = () => void updateReserve(db, r.id, { name: name.trim() || r.name, notes });

  return (
    <section>
      <PageHeader back={{ to: '/reserve', label: 'Designer’s Reserve' }} title={r.name} subtitle={whereText(r) || 'Place not set'} />
      {canEdit && (
        <>
          <Field label="Name">
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} onBlur={saveText} />
          </Field>
          <div style={{ height: '1rem' }} />
        </>
      )}
      <Field label="Where it is">
        {canEdit ? (
          <select
            value={whereValue}
            onChange={(e) => {
              const [kind, wid] = e.target.value.split(':');
              void updateReserve(db, r.id, { where: kind && wid ? { kind: kind as 'place' | 'location', id: wid } : null });
            }}
          >
            <option value="">Not set</option>
            <optgroup label="Totes and staging">
              {locations
                .filter((l) => l.status === 'active' && (l.kind === 'tote' || l.kind === 'staging'))
                .sort((a, b) => locationName(a).localeCompare(locationName(b)))
                .map((l) => (
                  <option key={l.id} value={`location:${l.id}`}>
                    {locationName(l)}
                  </option>
                ))}
            </optgroup>
            <optgroup label="Places">
              {places.map((p) => (
                <option key={p.id} value={`place:${p.id}`}>
                  {placePath(placeById, p.id)}
                </option>
              ))}
            </optgroup>
          </select>
        ) : (
          <span>{whereText(r) || 'Not set'}</span>
        )}
      </Field>
      <div style={{ height: '1rem' }} />
      <Field label="Notes">
        {canEdit ? <textarea value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={saveText} placeholder="Blush hydrangea heads, eucalyptus leaves, gold berries…" /> : <p>{r.notes || '—'}</p>}
      </Field>

      <div className="section">
        <h2>Photos</h2>
        <div className="grid-cards">
          {canEdit && queue && (
            <AddPhotoTile className="card-photo" label="Add photo" onCaptured={(img) => queue.enqueue({ kind: 'reserve', docId: r.id }, img, 'append').then(() => undefined)} />
          )}
          {pending && <img src={pending} alt="Uploading" className="card-photo" />}
          {[...(r.photos ?? [])].reverse().map((p) => (
            <StoredImage key={p.id} path={p.preview ?? p.original} alt="Reserve contents" className="card-photo" />
          ))}
        </div>
        {!r.photos?.length && !pending && !canEdit && <Empty>No photos yet.</Empty>}
      </div>
    </section>
  );
}
