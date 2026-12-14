import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { FULLNESS, locationName, photoReminderReason, placePath, type Location } from '../data/model';
import { closeTote, openTote } from '../data/openTotes';
import { confirmTotePhoto, setFullness, updateLocation } from '../data/ops';
import { useAuth } from '../lib/auth';
import { CaptureButton } from '../media/CaptureButton';
import { StoredImage } from '../media/StoredImage';
import { useUploads } from '../media/UploadsProvider';
import { ChipPicker } from '../ui/ChipPicker';
import { Sheet } from '../ui/Sheet';
import { Field, FullnessControl } from '../ui/controls';
import { PlaceSelect } from '../ui/pickers';
import { AddItemSheet } from './AddItemSheet';
import { Contents } from './Contents';
import type { Term } from '../domain/vocab';

/** A tote (/totes/:code) or a staging area (/staging/:id). */
export function LocationPage({ kind }: { kind: 'tote' | 'staging' }) {
  const params = useParams();
  const { ready, locations } = useInventory();
  const loc = kind === 'tote' ? locations.find((l) => l.kind === 'tote' && l.code === params.code) : locations.find((l) => l.id === params.id);
  if (!ready) return <p className="muted">Loading…</p>;
  if (!loc) return <p>Not found. <Link to={kind === 'tote' ? '/totes' : '/staging'}>Back</Link></p>;
  return <LocationView loc={loc} />;
}

function LocationView({ loc }: { loc: Location }) {
  const { db, vocab, placeById, holdings } = useInventory();
  const { canEdit } = useAuth();
  const { queue, summary } = useUploads();
  const navigate = useNavigate();
  const isTote = loc.kind === 'tote';
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [closing, setClosing] = useState(false);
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
    const reason = photoReminderReason(loc);
    if (reason && canEdit) setClosing(true);
    else leave();
  }

  function leave() {
    setTray(closeTote(loc.id));
    navigate('/totes');
  }

  return (
    <section>
      {isTote && <OpenTray current={loc.id} ids={tray} />}
      <div className="page-head">
        <div>
          <p className="eyebrow" style={{ margin: 0 }}>
            <Link to={isTote ? '/totes' : '/staging'}>{isTote ? 'Totes' : 'Staging'}</Link>
          </p>
          <h1>{locationName(loc)}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {isTote ? placePath(placeById, loc.placeId) || 'Place not assigned yet' : 'Temporary place'} · {pieces} piece{pieces === 1 ? '' : 's'}
          </p>
        </div>
        {canEdit && (
          <button className="btn btn--quiet btn--small" onClick={() => setEditing(true)}>
            Edit details
          </button>
        )}
      </div>

      {isTote && (
        <>
          <StoredImage className="hero-photo" path={loc.photo?.preview} localUrl={localPhoto} alt={`Photo of ${locationName(loc)}`} />
          <p className="muted" style={{ marginTop: '0.4rem' }}>
            {loc.photo ? `Photo ${new Date(loc.photo.takenAt).toLocaleDateString()}` : 'No photo yet'}
            {loc.photoConfirmedAt && loc.photo && loc.photoConfirmedAt > loc.photo.takenAt
              ? ` · confirmed ${new Date(loc.photoConfirmedAt).toLocaleDateString()}`
              : ''}
          </p>
          {canEdit && <CaptureButton label={loc.photo ? 'Retake tote photo' : 'Take tote photo'} onCaptured={(img) => capturePhoto(img)} />}

          <Field label={`How full · ${FULLNESS[loc.fullness]}`}>
            <FullnessControl value={loc.fullness} disabled={!canEdit} onChange={(f) => db && void setFullness(db, loc.id, f)} />
          </Field>
          {loc.packingGroupId && (
            <p className="muted">Packing group: {vocab.packingGroups.find((g) => g.id === loc.packingGroupId)?.name ?? loc.packingGroupId}</p>
          )}
        </>
      )}

      <div className="section">
        <h2>
          Contents
          {canEdit && (
            <button className="btn btn--small" onClick={() => setAdding(true)}>
              Add item
            </button>
          )}
        </h2>
        <Contents locationId={loc.id} />
      </div>

      {isTote && canEdit && (
        <div className="section">
          <button className="btn btn--quiet" onClick={finish}>
            Done with this tote
          </button>
        </div>
      )}

      {adding && <AddItemSheet locationId={loc.id} onClose={() => setAdding(false)} />}
      {editing && <EditLocationSheet loc={loc} onClose={() => setEditing(false)} />}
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
            label="Retake photo"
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
  const open = ids.map((id) => locationById.get(id)).filter((l): l is Location => !!l && l.kind === 'tote');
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

function EditLocationSheet({ loc, onClose }: { loc: Location; onClose: () => void }) {
  const { db, vocab } = useInventory();
  const [label, setLabel] = useState(loc.label);
  const [description, setDescription] = useState(loc.description);
  const [placeId, setPlaceId] = useState(loc.placeId);
  const [packingGroupId, setPackingGroupId] = useState(loc.packingGroupId);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!db) return;
    setBusy(true);
    await updateLocation(db, loc.id, { label: label.trim(), description: description.trim(), placeId, packingGroupId });
    setBusy(false);
    onClose();
  }
  const isTote = loc.kind === 'tote';
  return (
    <Sheet
      title={isTote ? `Tote ${loc.code}` : 'Staging area'}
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
      <Field label={isTote ? 'Short label (optional)' : 'Name'}>
        <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={isTote ? 'e.g. Gold & ivory florals' : 'e.g. Sorting table'} />
      </Field>
      <Field label="Description">
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      {isTote && (
        <>
          <Field label="Where it is" hint="Can be set after packing. Moving the tote moves everything in it.">
            <PlaceSelect value={placeId} onChange={setPlaceId} />
          </Field>
          <ChipPicker
            label="Packing group"
            single
            options={vocab.packingGroups as Term[]}
            value={packingGroupId ? [packingGroupId] : []}
            onChange={(v) => setPackingGroupId(v[0] ?? null)}
          />
        </>
      )}
    </Sheet>
  );
}
