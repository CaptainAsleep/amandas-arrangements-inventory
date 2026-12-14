import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { placeDescendants, placePath, type Place } from '../data/model';
import { addPlace, removePlace, updatePlace } from '../data/ops';
import { useAuth } from '../lib/auth';
import { Empty } from '../ui/controls';

/** Storage places at any level of detail (answer 5): unit › wall › shelf. */
export function Places() {
  const { db, places, placeById, locations } = useInventory();
  const { canEdit } = useAuth();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!db) return null;
  const db_ = db;

  const children = (parentId: string | null) => places.filter((p) => p.parentId === parentId);
  const totesAt = (id: string) => locations.filter((l) => l.kind === 'tote' && l.placeId === id).length;

  async function add(parentId: string | null, n: string) {
    if (!n.trim()) return;
    await addPlace(db_, n, parentId, children(parentId).length);
  }

  const node = (p: Place, depth: number): React.ReactNode => (
    <li key={p.id} style={{ paddingLeft: `${depth * 1.25}rem` }}>
      <PlaceRow
        place={p}
        totes={totesAt(p.id)}
        canEdit={canEdit}
        parents={places.filter((x) => !placeDescendants(places, p.id).has(x.id))}
        pathOf={(id) => placePath(placeById, id)}
        onRename={(n) => updatePlace(db_, p.id, { name: n })}
        onMove={(parentId) => updatePlace(db_, p.id, { parentId })}
        onAddChild={(n) => add(p.id, n)}
        onRemove={() => removePlace(db_, p.id, places, locations).catch((e) => setError((e as Error).message))}
      />
      <ul className="place-tree">{children(p.id).map((c) => node(c, 1))}</ul>
    </li>
  );

  return (
    <section>
      <p className="eyebrow" style={{ margin: 0 }}>
        <Link to="/settings">Settings</Link>
      </p>
      <h1>Storage places</h1>
      <p className="muted">As broad or as specific as you like. Totes can be given a place after they’re packed.</p>
      {error && <p className="form-error">{error}</p>}
      {places.length ? <ul className="place-tree">{children(null).map((p) => node(p, 0))}</ul> : <Empty>No places yet.</Empty>}
      {canEdit && (
        <div className="chips__add" style={{ marginTop: '1rem' }}>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Storage unit 14, Basement" aria-label="New place" />
          <button
            className="btn"
            disabled={!name.trim()}
            onClick={() => {
              void add(null, name);
              setName('');
            }}
          >
            Add
          </button>
        </div>
      )}
    </section>
  );
}

function PlaceRow(props: {
  place: Place;
  totes: number;
  canEdit: boolean;
  parents: Place[];
  pathOf: (id: string) => string;
  onRename: (n: string) => void;
  onMove: (parentId: string | null) => void;
  onAddChild: (n: string) => void;
  onRemove: () => void;
}) {
  const { place, canEdit } = props;
  const [open, setOpen] = useState(false);
  const [child, setChild] = useState('');
  return (
    <div className="place-row">
      <div className="place-row__line">
        <strong>{place.name}</strong>
        <span className="muted">{props.totes ? `${props.totes} tote${props.totes === 1 ? '' : 's'}` : ''}</span>
        {canEdit && (
          <button className="btn btn--quiet btn--small" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Close' : 'Edit'}
          </button>
        )}
      </div>
      {open && (
        <div className="place-row__edit">
          <input type="text" defaultValue={place.name} aria-label="Rename" onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== place.name && props.onRename(e.target.value.trim())} />
          <select value={place.parentId ?? ''} onChange={(e) => props.onMove(e.target.value || null)} aria-label="Inside">
            <option value="">Top level</option>
            {props.parents.map((p) => (
              <option key={p.id} value={p.id}>
                Inside {props.pathOf(p.id)}
              </option>
            ))}
          </select>
          <div className="chips__add">
            <input type="text" value={child} onChange={(e) => setChild(e.target.value)} placeholder={`Add a place inside ${place.name}`} aria-label="New place inside" />
            <button
              className="btn btn--small"
              disabled={!child.trim()}
              onClick={() => {
                props.onAddChild(child);
                setChild('');
              }}
            >
              Add
            </button>
          </div>
          <button className="btn btn--danger btn--small" onClick={props.onRemove}>
            Remove
          </button>
        </div>
      )}
    </div>
  );
}
