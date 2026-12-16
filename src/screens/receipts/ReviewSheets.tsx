import { useState } from 'react';
import { useInventory } from '../../data/InventoryProvider';
import type { ReceiptDoc } from '../../data/receiptOps';
import { confirmOverlap, resolveOverlap, saveStoreSetting } from '../../data/taskOps';
import { formatMoney, lineTotal, type ReceiptLine } from '../../domain/receipts';
import { seamLabel } from '../../domain/reconcile';
import { ITEM_NUMBER_LABELS, type ItemNumberMode, type StoreSetting, type StoredTask } from '../../domain/tasks';
import { StoredImage } from '../../media/StoredImage';
import { Sheet } from '../../ui/Sheet';
import { Field } from '../../ui/controls';

/** One reading of a line, as printed, with the photo it was read from. */
function Reading({ r, line, title, onOpen }: { r: ReceiptDoc; line: ReceiptLine; title: string; onOpen?: (fileId: string) => void }) {
  const file = line.source?.fileId ? (r.files ?? []).find((f) => f.id === line.source!.fileId) : undefined;
  return (
    <figure className="overlap-reading">
      <figcaption>
        <strong>{title}</strong>
        {line.source?.section ? (
          <span className="muted">
            {' '}
            · section {line.source.section}
            {line.source.pos ? `, line ${line.source.pos}` : ''}
            {line.source.cutOff ? ` (cut off at the ${line.source.cutOff})` : ''}
          </span>
        ) : null}
      </figcaption>
      <p className="overlap-reading__text">
        {line.description || '(no description)'}
        {line.itemNumber ? ` · #${line.itemNumber}` : ''}
        <br />
        <span className="muted">
          {line.purchaseQty} × {formatMoney(line.actualPriceCents)}
          {line.regularPriceCents ? ` (reg. ${formatMoney(line.regularPriceCents)})` : ''}
          {line.lineDiscountCents ? ` − ${formatMoney(line.lineDiscountCents)}` : ''} = {formatMoney(lineTotal(line))}
        </span>
      </p>
      {file ? (
        <button
          type="button"
          className="overlap-reading__photo"
          onClick={() => onOpen?.(file.id)}
          aria-label={`Open the photo of section ${line.source?.section ?? ''} full size`}
        >
          <StoredImage path={file.preview ?? file.thumb} alt="" />
        </button>
      ) : (
        <p className="muted overlap-reading__nophoto">{line.source?.fileId ? 'Photo still uploading.' : 'No photo for this line.'}</p>
      )}
    </figure>
  );
}

/**
 * Compare two readings that may be the same printed line (brief §2): the two
 * photos side by side, and one tap to Count once or Keep both. A reading
 * counted once can be restored here at any time.
 */
export function OverlapSheet({
  r,
  line,
  lines,
  stored,
  onClose,
  onOpenPhoto,
}: {
  r: ReceiptDoc;
  line: ReceiptLine;
  lines: ReceiptLine[];
  stored: StoredTask[];
  onClose: () => void;
  onOpenPhoto?: (fileId: string) => void;
}) {
  const { db } = useInventory();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const other = line.overlap ? (lines.find((l) => l.id === line.overlap!.otherLineId) ?? null) : null;
  const [first, second] = other ? [other, line].sort((a, b) => a.seq - b.seq) : [line, null];
  const state = line.overlap?.state;
  const setAside = [first, second].find((l) => l?.excluded) ?? null;

  async function confirm() {
    if (!db) return;
    setBusy(true);
    setError(null);
    try {
      await confirmOverlap(db, r.id, line, other);
      onClose();
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }

  async function choose(choice: 'countOnce' | 'keepBoth') {
    if (!db) return;
    setBusy(true);
    setError(null);
    try {
      await resolveOverlap(db, r.id, line, other, choice, stored);
      onClose();
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }

  return (
    <Sheet
      title={state === 'review' ? 'Same line, or bought twice?' : 'Photographed twice?'}
      open
      onClose={onClose}
      footer={
        <>
          {setAside ? (
            <>
              <button className="btn btn--quiet" disabled={busy} onClick={() => void choose('keepBoth')}>
                Restore: keep both
              </button>
              {state === 'auto' ? (
                <button className="btn" disabled={busy} onClick={() => void confirm()}>
                  Yes, it’s a duplicate
                </button>
              ) : (
                <button className="btn" disabled={busy} onClick={onClose}>
                  Done
                </button>
              )}
            </>
          ) : (
            <>
              <button className="btn btn--quiet" disabled={busy} onClick={() => void choose('keepBoth')}>
                Keep both
              </button>
              <button className="btn" disabled={busy} onClick={() => void choose('countOnce')}>
                Count once
              </button>
            </>
          )}
        </>
      }
    >
      <p style={{ margin: 0 }}>
        {state === 'review'
          ? `These two readings ${seamLabel(line.overlap?.seam)} match. Compare the photos: if it is one printed line, count it once. If the item was rung up twice, keep both.`
          : setAside
            ? state === 'auto'
              ? `This line looks photographed twice ${seamLabel(line.overlap?.seam)}, so the app counted it once. Compare the photos: if it’s one printed line, confirm it’s a duplicate. If it was really bought twice, restore it.`
              : `✓ You confirmed this is a duplicate: photographed twice ${seamLabel(line.overlap?.seam)}, counted once. Restore it if it was really bought twice.`
            : `Kept as two separate purchases.`}
      </p>
      {line.overlap?.why && <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>Why: {line.overlap.why}.</p>}
      <div className="overlap-compare">
        <Reading r={r} line={first} title={setAside === first ? 'Set aside' : 'First reading'} onOpen={onOpenPhoto} />
        {second ? (
          <Reading r={r} line={second} title={setAside === second ? 'Set aside' : 'Second reading'} onOpen={onOpenPhoto} />
        ) : (
          <p className="muted">The other reading is no longer on the receipt.</p>
        )}
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </Sheet>
  );
}

/**
 * What a store's printed item numbers mean (brief §6). Changing it changes how
 * open receipt lines are grouped for cataloging; no saved piece, price or
 * purchase record changes.
 */
export function StoreSheet({ retailer, setting, onClose }: { retailer: string; setting: StoreSetting; onClose: () => void }) {
  const { db } = useInventory();
  const [mode, setMode] = useState<ItemNumberMode>(setting.itemNumbers);
  const [assorted, setAssorted] = useState(setting.assorted.join(', '));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!db) return;
    setBusy(true);
    try {
      await saveStoreSetting(db, retailer, { name: setting.name, itemNumbers: mode, assorted: assorted.split(/[\s,]+/) });
      onClose();
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }

  const help: Record<ItemNumberMode, string> = {
    product: 'Each number is one product. Lines with the same number on a receipt are combined into one task, and items bought before under the number are suggested.',
    department: 'Numbers are department or generic codes shared by unrelated things. Lines stay separate; combine them yourself when they’re the same.',
    unknown: 'Not sure yet. Lines stay separate until you know how this store numbers things.',
  };

  return (
    <Sheet
      title={`Item numbers at ${setting.name}`}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={busy} onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      <div className="choices" role="radiogroup" aria-label="Receipt item numbers">
        {(['product', 'department', 'unknown'] as ItemNumberMode[]).map((m) => (
          <label key={m} className={`choice choice--radio${mode === m ? ' choice--on' : ''}`}>
            <input type="radio" name="item-numbers" checked={mode === m} onChange={() => setMode(m)} />
            <strong>{ITEM_NUMBER_LABELS[m]}</strong>
            <span>{help[m]}</span>
          </label>
        ))}
      </div>
      {mode === 'product' && (
        <Field label="Numbers for assorted items (optional)" hint="Never combined automatically, e.g. a bin of mixed ornaments under one number.">
          <input type="text" value={assorted} onChange={(e) => setAssorted(e.target.value)} inputMode="numeric" placeholder="198973796898" />
        </Field>
      )}
      <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
        Changes how open lines are grouped. Pieces already placed, prices and purchase history stay exactly as they are.
      </p>
      {error && <p className="form-error">{error}</p>}
    </Sheet>
  );
}
