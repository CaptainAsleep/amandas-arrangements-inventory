import { useState } from 'react';
import { useInventory } from '../data/InventoryProvider';
import { locationName } from '../data/model';
import { noteToteChange } from '../data/ops';
import { retireStock, transfer } from '../domain/stock';
import { STATUSES, STATUS_LABELS, type Status } from '../domain/types';
import { useActor } from '../lib/auth';
import { Sheet } from '../ui/Sheet';
import { Field, QtyStepper } from '../ui/controls';
import { LocationSelect } from '../ui/pickers';

type Action = 'move' | 'status' | 'retire';

const REASONS = ['Damaged beyond repair', 'Miscount (correction)', 'Lost', 'Divided into pieces', 'Given away', 'Other'];

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Move some or all of a quantity, change its status, or retire it (R08,
 * clarifications 2A–2C). Nothing changes until Amanda confirms.
 */
export function ChangeSheet({
  productId,
  locationId,
  status,
  max,
  onClose,
  defaultDest = '',
}: {
  productId: string;
  locationId: string;
  status: Status;
  max: number;
  onClose: () => void;
  /** Pre-chosen destination (e.g. a consolidation suggestion). Amanda can change it. */
  defaultDest?: string;
}) {
  const { db, productById, locationById } = useInventory();
  const actor = useActor();
  const product = productById.get(productId);
  const here = locationById.get(locationId);
  const [action, setAction] = useState<Action>('move');
  const [qty, setQty] = useState(max);
  const [dest, setDest] = useState(defaultDest);
  const [toStatus, setToStatus] = useState<Status>(status === 'available' ? 'damaged' : 'available');
  const [keepStatus, setKeepStatus] = useState(true);
  const [reason, setReason] = useState(REASONS[0]!);
  const [otherReason, setOtherReason] = useState('');
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (!db || !actor) return;
    setBusy(true);
    setError(null);
    try {
      if (action === 'move') {
        if (!dest) throw new Error('Choose where they’re going.');
        await transfer(db, actor, {
          productId,
          qty,
          from: { locationId, status },
          to: { locationId: dest, status: keepStatus ? status : toStatus },
        });
        await Promise.all([noteToteChange(db, locationId), noteToteChange(db, dest, { added: true })]);
      } else if (action === 'status') {
        if (toStatus === status) throw new Error('Choose a different status.');
        await transfer(db, actor, { productId, qty, from: { locationId, status }, to: { locationId, status: toStatus } });
      } else {
        const why = reason === 'Other' ? otherReason.trim() : reason;
        if (!why) throw new Error('Give a reason.');
        await retireStock(db, actor, { productId, locationId, status, qty, reason: why, date });
        await noteToteChange(db, locationId);
      }
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const label = { move: 'Move', status: 'Change status', retire: 'Retire' }[action];
  return (
    <Sheet
      title={product?.name ?? 'Change'}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button className={`btn ${action === 'retire' ? 'btn--danger' : ''}`} disabled={busy} onClick={() => void confirm()}>
            {busy ? 'Saving…' : `${label} ${qty}`}
          </button>
        </>
      }
    >
      <p className="muted" style={{ margin: 0 }}>
        {max}
        {/* Pieces in an arrangement aren't "available" individually; only an unusual status is worth saying. */}
        {here?.kind === 'arrangement' && status === 'available' ? '' : ` ${STATUS_LABELS[status].toLowerCase()}`} in{' '}
        {here ? locationName(here) : 'this place'}.
        {here?.kind === 'arrangement' && ' Moving them out makes them available individually again.'}
      </p>
      <div className="chips__list" role="radiogroup" aria-label="What to do">
        {(['move', 'status', 'retire'] as Action[]).map((a) => (
          <button key={a} type="button" role="radio" aria-checked={action === a} className={`chip ${action === a ? 'chip--on' : ''}`} onClick={() => setAction(a)}>
            {{ move: 'Move', status: 'Change status', retire: 'Retire' }[a]}
          </button>
        ))}
      </div>
      <Field label="How many">
        <QtyStepper value={qty} onChange={setQty} max={max} />
      </Field>

      {action === 'move' && (
        <>
          <Field label="To">
            <LocationSelect value={dest} onChange={setDest} exclude={locationId} />
          </Field>
          <label className="check">
            <input type="checkbox" checked={keepStatus} onChange={(e) => setKeepStatus(e.target.checked)} /> Keep status ({STATUS_LABELS[status]})
          </label>
          {!keepStatus && <StatusChips value={toStatus} onChange={setToStatus} />}
        </>
      )}

      {action === 'status' && <StatusChips value={toStatus} onChange={setToStatus} exclude={status} />}

      {action === 'retire' && (
        <>
          <p className="notice" style={{ margin: 0 }}>
            Retired pieces leave what you own. Their purchases, receipts and cost stay on record.
          </p>
          <Field label="Reason">
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              {REASONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </Field>
          {reason === 'Other' && (
            <Field label="Describe">
              <input type="text" value={otherReason} onChange={(e) => setOtherReason(e.target.value)} />
            </Field>
          )}
          <Field label="Date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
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

function StatusChips({ value, onChange, exclude }: { value: Status; onChange: (s: Status) => void; exclude?: Status }) {
  return (
    <fieldset className="chips">
      <legend>New status</legend>
      <div className="chips__list">
        {STATUSES.filter((s) => s !== exclude).map((s) => (
          <button key={s} type="button" className={`chip ${value === s ? 'chip--on' : ''}`} aria-pressed={value === s} onClick={() => onChange(s)}>
            {STATUS_LABELS[s]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
