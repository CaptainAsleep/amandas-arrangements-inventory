import { useState } from 'react';
import { createStaging, createTote } from '../data/ops';
import { useAuth } from '../lib/auth';
import { useInventory } from '../data/InventoryProvider';
import { locationName, placePath } from '../data/model';

/** All storage places as readable paths, deepest last. */
export function PlaceSelect({ value, onChange, id, emptyLabel = 'Not assigned yet' }: { value: string | null; onChange: (id: string | null) => void; id?: string; emptyLabel?: string }) {
  const { places, placeById } = useInventory();
  const options = places.map((p) => ({ id: p.id, label: placePath(placeById, p.id) })).sort((a, b) => a.label.localeCompare(b.label));
  return (
    <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{emptyLabel}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/**
 * Totes and staging areas (and, later, client homes). With `allowCreate`, a
 * new tote or staging area can be made here without leaving the item being
 * placed (Amanda, Dec 15).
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
  const { db, locations } = useInventory();
  const { canEdit } = useAuth();
  const [naming, setNaming] = useState(false);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const active = locations.filter((l) => l.status === 'active' && l.id !== exclude);
  const totes = active.filter((l) => l.kind === 'tote').sort((a, b) => a.code.localeCompare(b.code));
  const staging = active.filter((l) => l.kind === 'staging').sort((a, b) => a.label.localeCompare(b.label));
  const clients = active.filter((l) => l.kind === 'client');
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
    </>
  );
}
