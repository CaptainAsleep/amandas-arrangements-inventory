import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { fullnessLabel, locationName, normalizeToteCode, photoIsFresh, photoReminderReason, placePath, summarizeArrangement, toteCodeProblem, type Location } from '../data/model';
import { StoredImage } from '../media/StoredImage';
import { closeTote, openTote } from '../data/openTotes';
import { confirmTotePhoto, setFullness, updateLocation } from '../data/ops';
import { useAuth } from '../lib/auth';
import { CaptureButton } from '../media/CaptureButton';
import { PhotoBlock } from '../media/PhotoBlock';
import { PageHeader } from '../ui/PageHeader';
import { formatTimestamp, plural } from '../lib/format';
import { useUploads } from '../media/UploadsProvider';
import { ChipPicker } from '../ui/ChipPicker';
import { Sheet } from '../ui/Sheet';
import { Field, FullnessControl } from '../ui/controls';
import { PlaceSelect } from '../ui/pickers';
import { AddItemSheet } from './AddItemSheet';
import { Contents } from './Contents';
import { DeleteToteSheet } from './DeleteToteSheet';
import { TotePhotos } from './TotePhotos';
import type { Term } from '../domain/vocab';

/** A tote (/totes/:code) or a staging area (/staging/:id). */
export function LocationPage({ kind }: { kind: 'tote' | 'staging' }) {
  const params = useParams();
  const { ready, locations } = useInventory();
  const loc = kind === 'tote' ? locations.find((l) => l.kind === 'tote' && l.status === 'active' && l.code === params.code) : locations.find((l) => l.id === params.id);
  if (!ready) return <p className="muted">Loading…</p>;
  if (!loc) return <p>Not found. <Link to={kind === 'tote' ? '/totes' : '/staging'}>Back</Link></p>;
  return <LocationView loc={loc} />;
}

function LocationView({ loc }: { loc: Location }) {
  const { db, vocab, placeById, holdings, locations, productById } = useInventory();
  // A tote can hold whole arrangements alongside loose pieces (Dec 16).
  const arrangements = locations
    .filter((l) => l.kind === 'arrangement' && l.status === 'active' && l.within?.kind === 'location' && l.within.id === loc.id)
    .sort((a, b) => a.label.localeCompare(b.label));
  const { canEdit } = useAuth();
  const { queue, summary } = useUploads();
  const navigate = useNavigate();
  const isTote = loc.kind === 'tote';
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [closing, setClosing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [tray, setTray] = useState<string[]>([]);
  const [localPhoto, setLocalPhoto] = useState<string | null>(null);
  const pieces = holdings.filter((h) => h.locationId === loc.id).reduce((n, h) => n + h.qty, 0);

  useEffect(() => {
    if (isTote) setTray(openTote(loc.id));
  }, [isTote, loc.id]);

  useEffect(() => {
    if (!queue) return;
    void queue.localPreviewFor({ kind: 'location', docId: loc.id }).then(setLocalPhoto);
  }, [queue, summary, loc.id]);

  async function capturePhoto(img: Parameters<NonNullable<typeof queue>['enqueue']>[1]) {
    if (!queue || !db) return;
    // Remember how full it was when photographed, for the reminder (R11a).
    await updateLocation(db, loc.id, { photoFullness: loc.fullness });
    await queue.enqueue({ kind: 'location', docId: loc.id }, img, 'replace');
  }

  function finish() {
    // A photo still uploading was only just taken: nothing to ask.
    const reason = localPhoto ? null : photoReminderReason(loc);
    if (reason && canEdit) setClosing(true);
    else leave();
  }

  function leave() {
    setTray(closeTote(loc.id));
    navigate('/totes');
  }

  const pg = loc.packingGroupId ? vocab.packingGroups.find((g) => g.id === loc.packingGroupId)?.name : null;
  const photoCaption = loc.photo
    ? `Photo ${formatTimestamp(loc.photo.takenAt)}${loc.photoConfirmedAt && loc.photoConfirmedAt > loc.photo.takenAt ? ` · confirmed ${formatTimestamp(loc.photoConfirmedAt)}` : ''}`
    : undefined;

  const contents = (
    <div className="section" style={isTote ? undefined : { marginTop: 0 }}>
      <h2>
        Contents
        {canEdit && (
          <button className="btn btn--small" onClick={() => setAdding(true)}>
            Add item
          </button>
        )}
      </h2>
      <Contents
        locationId={loc.id}
        onAdd={canEdit && !arrangements.length ? () => setAdding(true) : undefined}
        emptyText={arrangements.length ? 'No loose pieces recorded here.' : undefined}
      />
      {arrangements.length > 0 && (
        <>
          <h3 className="sub-group" style={{ marginTop: '1rem' }}>
            Arrangements in here
          </h3>
          <ul className="rows">
            {arrangements.map((a) => {
              const s = summarizeArrangement(a.id, holdings, productById);
              return (
                <li key={a.id} className="row">
                  <StoredImage path={a.photo?.thumb} alt="" />
                  <div className="row__main">
                    <Link className="row__title" to={`/arrangements/${a.id}`}>
                      {a.label}
                    </Link>
                    <div className="card__meta">{plural(s.pieces, 'piece')} recorded</div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );

  return (
    <section>
      {isTote && <OpenTray current={loc.id} ids={tray} />}
      <PageHeader
        back={{ to: isTote ? '/totes' : '/staging', label: isTote ? 'Totes' : 'Places' }}
        title={isTote ? `Tote ${loc.code}` : loc.label || 'Place'}
        subtitle={
          <>
            {isTote && loc.label ? <>{loc.label} · </> : null}
            {isTote ? placePath(placeById, loc.placeId) || 'Place not set' : 'Place'} · {plural(pieces, arrangements.length ? 'loose piece' : 'piece')}
            {arrangements.length > 0 && ` · ${plural(arrangements.length, 'arrangement')}`}
          </>
        }
        actions={
          canEdit && (
            <button className="btn btn--quiet btn--small" onClick={() => setEditing(true)}>
              Edit
            </button>
          )
        }
      />

      {isTote ? (
        <div className="detail">
          <div className="detail__side">
            <PhotoBlock
              path={loc.photo?.preview}
              original={loc.photo?.original}
              localUrl={localPhoto}
              alt={`Photo of ${locationName(loc)}`}
              canEdit={canEdit}
              emptyLabel="Photograph this tote"
              caption={photoCaption}
              onCaptured={(img) => capturePhoto(img)}
              changeLabel="Add photo"
              multiple
            />
            <TotePhotos tote={loc} canEdit={canEdit} uploading={Boolean(localPhoto)} />
          </div>
          <div>
            <Field label={`How full · ${fullnessLabel(loc.fullness, pieces)}`}>
              <FullnessControl value={loc.fullness} disabled={!canEdit} onChange={(f) => db && void setFullness(db, loc.id, f, { photoShowsIt: Boolean(localPhoto) || photoIsFresh(loc) })} />
            </Field>
            {pg && <p className="muted" style={{ marginBottom: 0 }}>Packing group: {pg}</p>}
            {contents}
            {canEdit && (
              <div className="section">
                <button className="btn btn--quiet" onClick={finish}>
                  Done with this tote
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        contents
      )}

      {adding && <AddItemSheet locationId={loc.id} onClose={() => setAdding(false)} />}
      {editing && (
        <EditLocationSheet
          loc={loc}
          onClose={() => setEditing(false)}
          onDelete={() => {
            setEditing(false);
            setDeleting(true);
          }}
        />
      )}
      {deleting && <DeleteToteSheet tote={loc} onClose={() => setDeleting(false)} />}
      {closing && (
        <Sheet
          title="Refresh the tote photo?"
          open
          onClose={() => setClosing(false)}
          footer={
            <>
              <button className="btn btn--quiet" onClick={leave}>
                Not now
              </button>
              <button
                className="btn btn--quiet"
                onClick={() => {
                  if (db) void confirmTotePhoto(db, loc);
                  leave();
                }}
              >
                Photo still matches
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>{photoReminderReason(loc)}</p>
          <CaptureButton
            label="Take a new photo"
            onCaptured={async (img) => {
              await capturePhoto(img);
              leave();
            }}
          />
        </Sheet>
      )}
    </section>
  );
}

function OpenTray({ current, ids }: { current: string; ids: string[] }) {
  const { locationById } = useInventory();
  const open = ids.map((id) => locationById.get(id)).filter((l): l is Location => !!l && l.kind === 'tote' && l.status === 'active');
  if (open.length < 2) return null;
  return (
    <nav className="tray" aria-label="Open totes">
      {open.map((l) => (
        <Link key={l.id} to={`/totes/${l.code}`} className={`chip ${l.id === current ? 'chip--on' : ''}`} aria-current={l.id === current ? 'page' : undefined}>
          {l.code}
        </Link>
      ))}
    </nav>
  );
}

function EditLocationSheet({ loc, onClose, onDelete }: { loc: Location; onClose: () => void; onDelete: () => void }) {
  const { db, vocab, locations } = useInventory();
  const navigate = useNavigate();
  const [code, setCode] = useState(loc.code);
  const [label, setLabel] = useState(loc.label);
  const [description, setDescription] = useState(loc.description);
  const [placeId, setPlaceId] = useState(loc.placeId);
  const [packingGroupId, setPackingGroupId] = useState(loc.packingGroupId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isTote = loc.kind === 'tote';
  async function save() {
    if (!db) return;
    // Renaming a tote (Michael, Dec 20): "Tote 002" → "Tote CW01". Its contents and history don't move.
    const newCode = isTote ? normalizeToteCode(code) : loc.code;
    if (newCode !== loc.code) {
      const problem = toteCodeProblem(newCode, locations, loc.id);
      if (problem) return setError(problem);
    }
    // A label that only repeats the new name ("Tote CW01 · CW01") is dropped.
    const newLabel = isTote && label.trim().toUpperCase() === newCode ? '' : label.trim();
    setBusy(true);
    await updateLocation(db, loc.id, { code: newCode, label: newLabel, description: description.trim(), placeId, packingGroupId });
    setBusy(false);
    onClose();
    if (newCode !== loc.code) navigate(`/totes/${newCode}`, { replace: true });
  }
  return (
    <Sheet
      title={isTote ? `Tote ${loc.code}` : 'Place'}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={busy} onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      {isTote && (
        <Field label="Tote name or number" hint="Your own code, like CW01, or the number it was given. It shows as “Tote CW01”.">
          <input
            type="text"
            value={code}
            autoCapitalize="characters"
            placeholder="e.g. CW01"
            onChange={(e) => {
              setCode(e.target.value);
              setError(null);
            }}
          />
        </Field>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <Field label={isTote ? 'Short label (optional)' : 'Name'}>
        <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={isTote ? 'e.g. Gold & ivory florals' : 'e.g. Sorting table'} />
      </Field>
      <Field label="Description">
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      {isTote && (
        <>
          <Field label="Where it is" hint="Garage, storage unit, a shelf. Set or change it any time; moving the tote moves everything in it.">
            <PlaceSelect value={placeId} onChange={setPlaceId} />
          </Field>
          <ChipPicker
            label="Packing group"
            single
            options={vocab.packingGroups as Term[]}
            value={packingGroupId ? [packingGroupId] : []}
            onChange={(v) => setPackingGroupId(v[0] ?? null)}
          />
          <button type="button" className="btn btn--danger btn--small" style={{ justifySelf: 'start', alignSelf: 'flex-start' }} onClick={onDelete}>
            Delete this tote…
          </button>
        </>
      )}
    </Sheet>
  );
}
