import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { toteContents, type Location } from '../data/model';
import { closeTote } from '../data/openTotes';
import { deleteTote, noteToteChange, updateReserve } from '../data/ops';
import { moveArrangement, transfer } from '../domain/stock';
import { STATUS_LABELS } from '../domain/types';
import { useActor } from '../lib/auth';
import { plural } from '../lib/format';
import { StoredImage } from '../media/StoredImage';
import { Sheet } from '../ui/Sheet';
import { Field } from '../ui/controls';
import { LocationSelect } from '../ui/pickers';
import { useToast } from '../ui/Toast';

/**
 * Delete a tote (Michael, Dec 29). Anything still recorded in it is listed and
 * has to move first, all together or a few at a time to different places. The
 * record is kept as retired, so past moves still say where things were.
 */
export function DeleteToteSheet({ tote, onClose }: { tote: Location; onClose: () => void }) {
  const { db, holdings, locations, reserves, productById } = useInventory();
  const actor = useActor();
  const navigate = useNavigate();
  const toast = useToast();
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [dest, setDest] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const contents = useMemo(() => toteContents(tote.id, holdings, locations, reserves), [tote.id, holdings, locations, reserves]);
  const { pieces } = contents;

  const rows = [
    ...contents.holdings.map((h) => {
      const p = productById.get(h.productId);
      return {
        id: h.id,
        name: p?.name ?? 'Unknown item',
        thumb: p?.photo?.thumb,
        note: `${plural(h.qty, 'piece')}${h.status === 'available' ? '' : ` · ${STATUS_LABELS[h.status]}`}`,
        move: () => transfer(db!, actor!, { productId: h.productId, qty: h.qty, from: { locationId: tote.id, status: h.status }, to: { locationId: dest, status: h.status } }),
      };
    }),
    ...contents.arrangements.map((a) => ({
      id: a.id,
      name: a.label || 'Arrangement',
      thumb: a.photo?.thumb,
      note: 'Arrangement, kept whole',
      move: () => moveArrangement(db!, actor!, { arrangementId: a.id, from: a.within ?? null, to: { kind: 'location', id: dest } }),
    })),
    ...contents.reserves.map((r) => ({
      id: r.id,
      name: r.name,
      thumb: r.photos?.[0]?.thumb,
      note: 'Designer’s Reserve container',
      move: () => updateReserve(db!, r.id, { where: { kind: 'location', id: dest } }),
    })),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const chosen = rows.filter((r) => !skip.has(r.id));
  const empty = rows.length === 0;

  async function moveChosen() {
    if (!db || !actor || !dest) return;
    setBusy(true);
    setError(null);
    let moved = 0;
    try {
      for (const r of chosen) {
        await r.move();
        moved++;
      }
      setSkip(new Set());
    } catch (e) {
      setError(`${(e as Error).message}${moved ? ` The ${moved} before it moved.` : ''}`);
    } finally {
      if (moved) await noteToteChange(db, dest, { added: true, count: moved });
      setBusy(false);
    }
  }

  async function remove() {
    if (!db) return;
    setBusy(true);
    setError(null);
    try {
      await deleteTote(db, tote.id);
      closeTote(tote.id);
      toast({ text: `✓ Tote ${tote.code} deleted` });
      navigate('/totes', { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={`Delete Tote ${tote.code}?`}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onClose}>
            {empty ? 'Keep it' : 'Cancel'}
          </button>
          {empty ? (
            <button className="btn btn--danger" disabled={busy} onClick={() => void remove()}>
              {busy ? 'Deleting…' : `Delete Tote ${tote.code}`}
            </button>
          ) : (
            <button className="btn" disabled={busy || !dest || !chosen.length} onClick={() => void moveChosen()}>
              {busy ? 'Moving…' : chosen.length === rows.length ? 'Move everything' : `Move ${chosen.length} of ${rows.length}`}
            </button>
          )}
        </>
      }
    >
      {empty ? (
        <p style={{ margin: 0 }}>Nothing is recorded in this tote. Deleting it takes it off your lists, along with its photos.</p>
      ) : (
        <>
          <p className="notice" style={{ margin: 0 }}>
            This tote isn’t empty{pieces > 0 ? `: ${plural(pieces, 'piece')} recorded in it` : ''}. Move what’s here first, then you can delete it.
          </p>
          <Field label="Move to">
            <LocationSelect value={dest} onChange={setDest} exclude={tote.id} allowCreate containersOnly />
          </Field>
          <p className="muted" style={{ margin: 0 }}>
            Untick anything that’s going somewhere else, and move it after.
          </p>
          <ul className="rows">
            {rows.map((r) => (
              <li key={r.id}>
                <label className="move-row">
                  <input
                    type="checkbox"
                    checked={!skip.has(r.id)}
                    disabled={busy}
                    onChange={(e) => {
                      const next = new Set(skip);
                      if (e.target.checked) next.delete(r.id);
                      else next.add(r.id);
                      setSkip(next);
                    }}
                  />
                  <StoredImage path={r.thumb} alt="" />
                  <span>
                    <span className="row__title">{r.name}</span>
                    <span className="card__meta">{r.note}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </Sheet>
  );
}
