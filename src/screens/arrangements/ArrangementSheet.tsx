import { useEffect, useState } from 'react';
import { useInventory } from '../../data/InventoryProvider';
import { locationName, type Location } from '../../data/model';
import { addVocabTerm, createArrangement, updateLocation } from '../../data/ops';
import type { ArrangementWithin } from '../../domain/stock';
import { useAuth } from '../../lib/auth';
import { CaptureButton } from '../../media/CaptureButton';
import type { ProcessedImage } from '../../media/process';
import { useUploads } from '../../media/UploadsProvider';
import { ChipPicker } from '../../ui/ChipPicker';
import { Field } from '../../ui/controls';
import { Sheet } from '../../ui/Sheet';

const HOME = '__home';

export function withinValue(w: ArrangementWithin | null | undefined): string {
  if (!w) return '';
  return w.kind === 'home' ? HOME : w.id;
}

export function withinFrom(v: string): ArrangementWithin | null {
  if (!v) return null;
  return v === HOME ? { kind: 'home' } : { kind: 'location', id: v };
}

/** Where an arrangement itself is: on display at home, or in a tote or staging area. */
export function WithinSelect({ value, onChange, id }: { value: string; onChange: (v: string) => void; id?: string }) {
  const { locations } = useInventory();
  const active = locations.filter((l) => l.status === 'active');
  const totes = active.filter((l) => l.kind === 'tote').sort((a, b) => a.code.localeCompare(b.code));
  const staging = active.filter((l) => l.kind === 'staging').sort((a, b) => a.label.localeCompare(b.label));
  const group = (label: string, list: Location[]) =>
    !!list.length && (
      <optgroup label={label}>
        {list.map((l) => (
          <option key={l.id} value={l.id}>
            {locationName(l)}
          </option>
        ))}
      </optgroup>
    );
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose…</option>
      <option value={HOME}>Home · on display (deployed)</option>
      {group('Staging', staging)}
      {group('Totes', totes)}
    </select>
  );
}

function Preview({ blob }: { blob: Blob }) {
  const [url] = useState(() => URL.createObjectURL(blob));
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img className="hero-photo" src={url} alt="New arrangement" style={{ maxHeight: 200 }} />;
}

/**
 * Make a new arrangement, or edit one's details (Amanda, Dec 16). Only a name
 * and where it is are needed; photo, seasons and notes if she has them handy.
 * Opened from a placement list it stacks over the receipt line, so the line's
 * quantity and other choices are kept while she makes it.
 */
export function ArrangementSheet({
  arrangement,
  onClose,
  onSaved,
}: {
  arrangement?: Location;
  onClose: () => void;
  onSaved?: (id: string, name: string) => void;
}) {
  const { db, vocab } = useInventory();
  const { canEdit } = useAuth();
  const { queue } = useUploads();
  const editing = !!arrangement;
  const [name, setName] = useState(arrangement?.label ?? '');
  const [where, setWhere] = useState(withinValue(arrangement?.within));
  const [seasons, setSeasons] = useState<string[]>(arrangement?.seasons ?? []);
  const [notes, setNotes] = useState(arrangement?.description ?? '');
  const [photo, setPhoto] = useState<ProcessedImage | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problem = !name.trim() ? 'Give the arrangement a name.' : !editing && !where ? 'Choose where it is now.' : null;

  async function save() {
    if (!db) return;
    setTried(true);
    setError(null);
    if (problem) return;
    setBusy(true);
    try {
      let id = arrangement?.id;
      if (id) {
        await updateLocation(db, id, { label: name.trim(), seasons, description: notes.trim() });
      } else {
        id = await createArrangement(db, { name, within: withinFrom(where), seasons, notes });
      }
      if (photo && queue) await queue.enqueue({ kind: 'location', docId: id }, photo, 'replace');
      onSaved?.(id, name.trim());
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={editing ? 'Arrangement details' : 'New arrangement'}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onClose}>
            {editing ? 'Cancel' : 'Back'}
          </button>
          <button className="btn" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : editing ? 'Save' : 'Save arrangement'}
          </button>
        </>
      }
    >
      <Field label="Name">
        <input type="text" value={name} autoFocus={!editing} placeholder="e.g. Christmas Centerpiece" onChange={(e) => setName(e.target.value)} />
      </Field>
      {!editing && (
        <Field label="Where it is now" hint="Moving it later keeps every piece with it.">
          <WithinSelect value={where} onChange={setWhere} />
        </Field>
      )}
      <div>
        {photo?.preview && <Preview blob={photo.preview} />}
        <CaptureButton label={photo ? 'Retake photo' : editing ? 'Add or replace photo' : 'Photo (optional)'} onCaptured={(img) => setPhoto(img)} />
      </div>
      <ChipPicker
        label="Seasons"
        options={vocab.seasons}
        value={seasons}
        onChange={setSeasons}
        onAdd={canEdit && db ? (n: string) => addVocabTerm(db, vocab, 'seasons', n) : undefined}
      />
      <Field label="Notes (optional)">
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      {!editing && (
        <p className="muted" style={{ margin: 0 }}>
          Starts as <strong>Partially cataloged</strong>. Add the pieces you know now and the rest whenever you get to them.
        </p>
      )}
      {((tried && problem) || error) && !busy && (
        <p className="form-error" role="alert">
          {error ?? problem}
        </p>
      )}
    </Sheet>
  );
}
