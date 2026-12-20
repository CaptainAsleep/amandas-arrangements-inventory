import { useState } from 'react';
import { addPlace, createStaging, createTote } from '../data/ops';
import { useAuth } from '../lib/auth';
import { useInventory } from '../data/InventoryProvider';
import { arrangementWhere, locationName, placePath } from '../data/model';
import { ArrangementSheet } from '../screens/arrangements/ArrangementSheet';

/**
 * All storage places as readable paths, deepest last. Editors can make a new
 * place right here (Michael, Dec 20: the list was empty until places were set
 * up in Settings, so a tote couldn't be given a place at all). A new place is
 * top level, or inside the place currently chosen; deeper nesting is in
 * Settings › Storage places.
 */
export function PlaceSelect({ value, onChange, id, emptyLabel = 'Not assigned yet' }: { value: string | null; onChange: (id: string | null) => void; id?: string; emptyLabel?: string }) {
  const { db, places, placeById, locations } = useInventory();
  const { canEdit } = useAuth();
  // The garage, big room and other staging areas are places a tote can be too.
  const staging = locations.filter((l) => l.kind === 'staging' && l.status === 'active').sort((a, b) => a.label.localeCompare(b.label));
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [inside, setInside] = useState(false);
  const [busy, setBusy] = useState(false);
  const options = places.map((p) => ({ id: p.id, label: placePath(placeById, p.id) })).sort((a, b) => a.label.localeCompare(b.label));
  const parent = value && places.some((p) => p.id === value) ? value : null;

  async function make() {
    if (!db || !name.trim()) return;
    setBusy(true);
    try {
      const parentId = inside ? parent : null;
      const sort = places.filter((p) => p.parentId === parentId).length;
      const newId = await addPlace(db, name.trim(), parentId, sort);
      onChange(newId);
      setNaming(false);
      setName('');
      setInside(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <select
        id={id}
        value={value ?? ''}
        disabled={busy}
        onChange={(e) => {
          if (e.target.value === '__place') return setNaming(true);
          onChange(e.target.value || null);
        }}
      >
        <option value="">{emptyLabel}</option>
        {!!staging.length && (
          <optgroup label="Staging areas">
            {staging.map((l) => (
              <option key={l.id} value={l.id}>
                {locationName(l)}
              </option>
            ))}
          </optgroup>
        )}
        {!!options.length && (
          <optgroup label="Storage places">
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </optgroup>
        )}
        {canEdit && db && <option value="__place">+ New place…</option>}
      </select>
      {naming && (
        <>
          <div className="inline-create">
            <input
              type="text"
              value={name}
              autoFocus
              placeholder="e.g. Garage, Storage unit"
              aria-label="New place name"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void make())}
            />
            <button type="button" className="btn btn--small" disabled={busy || !name.trim()} onClick={() => void make()}>
              Add place
            </button>
            <button type="button" className="btn btn--small btn--quiet" onClick={() => setNaming(false)}>
              Cancel
            </button>
          </div>
          {parent && (
            <label className="check">
              <input type="checkbox" checked={inside} onChange={(e) => setInside(e.target.checked)} /> Inside {placePath(placeById, parent)} (like a shelf)
            </label>
          )}
        </>
      )}
    </>
  );
}

/**
 * Totes, staging areas and arrangements (and, later, client homes). With
 * `allowCreate`, a new tote, staging area or arrangement can be made here
 * without leaving the item being placed (Amanda, Dec 15 and 16). A new
 * arrangement opens over the current sheet; saving it comes straight back
 * with it chosen and everything else as it was.
 */
export function LocationSelect({
  value,
  onChange,
  exclude,
  id,
  allowCreate,
}: {
  value: string;
  onChange: (id: string) => void;
  exclude?: string;
  id?: string;
  allowCreate?: boolean;
}) {
  const { db, locations, locationById } = useInventory();
  const { canEdit } = useAuth();
  const [naming, setNaming] = useState(false);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const active = locations.filter((l) => l.status === 'active' && l.id !== exclude);
  const totes = active.filter((l) => l.kind === 'tote').sort((a, b) => a.code.localeCompare(b.code));
  const staging = active.filter((l) => l.kind === 'staging').sort((a, b) => a.label.localeCompare(b.label));
  const clients = active.filter((l) => l.kind === 'client');
  const arrangements = active.filter((l) => l.kind === 'arrangement').sort((a, b) => a.label.localeCompare(b.label));
  const [arranging, setArranging] = useState(false);
  const creating = allowCreate && canEdit && db;

  async function pick(v: string) {
    if (v === '__tote' && db) {
      setBusy(true);
      try {
        const t = await createTote(db, locations);
        setMade(`Tote ${t.code} made. Give it a place and label on its page any time.`);
        onChange(t.id);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (v === '__staging') {
      setNaming(true);
      return;
    }
    if (v === '__arrangement') {
      setNaming(false);
      setArranging(true);
      return;
    }
    setMade(null);
    onChange(v);
  }

  async function makeStaging() {
    if (!db || !label.trim()) return;
    setBusy(true);
    try {
      const newId = await createStaging(db, label);
      onChange(newId);
      setMade(`Staging area “${label.trim()}” made.`);
      setNaming(false);
      setLabel('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <select id={id} value={value} disabled={busy} onChange={(e) => void pick(e.target.value)}>
        <option value="">Choose…</option>
        {!!staging.length && (
          <optgroup label="Staging">
            {staging.map((l) => (
              <option key={l.id} value={l.id}>
                {locationName(l)}
              </option>
            ))}
          </optgroup>
        )}
        {!!totes.length && (
          <optgroup label="Totes">
            {totes.map((l) => (
              <option key={l.id} value={l.id}>
                {locationName(l)}
              </option>
            ))}
          </optgroup>
        )}
        {!!arrangements.length && (
          <optgroup label="Arrangements">
            {arrangements.map((l) => (
              <option key={l.id} value={l.id}>
                {locationName(l)} · {arrangementWhere(l, locationById).replace(/^On display at home$/, 'at home').replace(/^In /, 'in ')}
              </option>
            ))}
          </optgroup>
        )}
        {!!clients.length && (
          <optgroup label="Client homes">
            {clients.map((l) => (
              <option key={l.id} value={l.id}>
                {locationName(l)}
              </option>
            ))}
          </optgroup>
        )}
        {creating && (
          <optgroup label="New">
            <option value="__tote">+ New tote</option>
            <option value="__staging">+ New staging area…</option>
            <option value="__arrangement">+ New arrangement…</option>
          </optgroup>
        )}
      </select>
      {naming && (
        <div className="inline-create">
          <input type="text" value={label} autoFocus placeholder="e.g. Sorting table" aria-label="New staging area name" onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void makeStaging())} />
          <button type="button" className="btn btn--small" disabled={busy || !label.trim()} onClick={() => void makeStaging()}>
            Make it
          </button>
          <button type="button" className="btn btn--small btn--quiet" onClick={() => setNaming(false)}>
            Cancel
          </button>
        </div>
      )}
      {made && <p className="muted inline-create__note">{made}</p>}
      {arranging && (
        <ArrangementSheet
          onClose={() => setArranging(false)}
          onSaved={(newId, name) => {
            onChange(newId);
            setMade(`Arrangement “${name}” made. Its other pieces can be added any time.`);
          }}
        />
      )}
    </>
  );
}
