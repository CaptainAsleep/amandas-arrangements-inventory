import { useEffect, useState } from 'react';
import { useInventory } from '../../data/InventoryProvider';
import { locationName, type Product } from '../../data/model';
import {
  classifyLine,
  deleteLine,
  matchLineToStock,
  placeFromLine,
  addLine,
  undoLine,
  updateLine,
  type Placement,
  type ReceiptDoc,
} from '../../data/receiptOps';
import { noteToteChange, updateLocation } from '../../data/ops';
import { formatMoney, lineTotal, parseMoney, remainingUnits, unitCost, type LineClass, type ReceiptLine } from '../../domain/receipts';
import { createProduct, newOpId, UndoBlocked } from '../../domain/stock';
import { STATUSES, STATUS_LABELS, type Status } from '../../domain/types';
import { useActor } from '../../lib/auth';
import { CaptureButton } from '../../media/CaptureButton';
import { useUploads } from '../../media/UploadsProvider';
import type { ProcessedImage } from '../../media/process';
import { ProductPicker } from '../../ui/ProductPicker';
import { Sheet } from '../../ui/Sheet';
import { Field, QtyStepper } from '../../ui/controls';
import { LocationSelect } from '../../ui/pickers';
import { EMPTY_DRAFT, ProductFields, type ProductDraft } from '../ProductFields';

// ---------- add / edit a line ----------

export function LineEditSheet({
  receiptId,
  seq,
  line,
  onClose,
}: {
  receiptId: string;
  seq: number;
  line?: ReceiptLine;
  onClose: () => void;
}) {
  const { db } = useInventory();
  const c = (v: number | null | undefined) => (v === null || v === undefined ? '' : (v / 100).toFixed(2));
  const [f, setF] = useState({
    description: line?.description ?? '',
    itemNumber: line?.itemNumber ?? '',
    actual: c(line?.actualPriceCents),
    regular: c(line?.regularPriceCents),
    discount: c(line?.lineDiscountCents),
    total: c(line?.lineTotalCents),
  });
  const [qty, setQty] = useState(line?.purchaseQty ?? 1);
  const [units, setUnits] = useState(line?.expectedUnits ?? 1);
  const [unitsTouched, setUnitsTouched] = useState(Boolean(line));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const recorded = line?.recordedUnits ?? 0;
  const [initial] = useState(() => JSON.stringify({ f, qty, units }));
  const dirty = JSON.stringify({ f, qty, units }) !== initial;

  async function save(another: boolean) {
    if (!db) return;
    const money = {
      actualPriceCents: parseMoney(f.actual),
      regularPriceCents: parseMoney(f.regular),
      lineDiscountCents: parseMoney(f.discount),
      lineTotalCents: parseMoney(f.total),
    };
    if (Object.values(money).some((v) => Number.isNaN(v))) return setError('Check the amounts: numbers only, like 11.99.');
    if (!f.description.trim()) return setError('Describe the line as printed.');
    if (units < recorded) return setError(`${recorded} pieces are already placed; usable pieces can’t be fewer.`);
    setBusy(true);
    const data = { description: f.description.trim(), itemNumber: f.itemNumber.trim(), purchaseQty: qty, expectedUnits: units, ...money };
    if (line) await updateLine(db, receiptId, line.id, data);
    else await addLine(db, receiptId, seq, { ...data, class: 'inventory' });
    setBusy(false);
    if (another && !line) {
      setF({ description: '', itemNumber: '', actual: '', regular: '', discount: '', total: '' });
      setQty(1);
      setUnits(1);
      setUnitsTouched(false);
      setError(null);
    } else onClose();
  }

  const preview = lineTotal({
    lineTotalCents: parseMoney(f.total) ?? null,
    actualPriceCents: parseMoney(f.actual) ?? null,
    purchaseQty: qty,
    lineDiscountCents: parseMoney(f.discount) ?? null,
  });

  return (
    <Sheet
      title={line ? 'Edit line' : 'Add line'}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" disabled={busy} onClick={onClose}>
            {dirty ? 'Discard changes' : 'Cancel'}
          </button>
          {!line && (
            <button className="btn btn--quiet" disabled={busy} onClick={() => void save(true)}>
              Save &amp; add another
            </button>
          )}
          <button className="btn" disabled={busy} onClick={() => void save(false)}>
            Save
          </button>
        </>
      }
    >
      <Field label="Description as printed">
        <input type="text" value={f.description} onChange={set('description')} placeholder="GLASS ORNAMENT 50PK" autoFocus={!line} />
      </Field>
      <Field label="Item number (optional)">
        <input type="text" value={f.itemNumber} onChange={set('itemNumber')} inputMode="numeric" />
      </Field>
      <div className="two-col">
        <Field label="Quantity bought">
          <QtyStepper
            value={qty}
            onChange={(n) => {
              setQty(n);
              if (!unitsTouched) setUnits(n);
            }}
          />
        </Field>
        <Field label="Paid each ($)">
          <input type="text" inputMode="decimal" value={f.actual} onChange={set('actual')} />
        </Field>
        <Field label="Regular price each ($)">
          <input type="text" inputMode="decimal" value={f.regular} onChange={set('regular')} />
        </Field>
        <Field label="Line discount ($)">
          <input type="text" inputMode="decimal" value={f.discount} onChange={set('discount')} />
        </Field>
      </div>
      <Field label="Line total as printed ($)" hint={`Leave empty to calculate${preview !== null ? `: ${formatMoney(preview)}` : ''}.`}>
        <input type="text" inputMode="decimal" value={f.total} onChange={set('total')} />
      </Field>
      <Field label="Usable pieces" hint="Two 50-packs = 100 ornaments. An intact bouquet = 1.">
        <QtyStepper
          value={units}
          min={Math.max(1, recorded)}
          onChange={(n) => {
            setUnits(n);
            setUnitsTouched(true);
          }}
        />
      </Field>
      {error && <p className="form-error">{error}</p>}
    </Sheet>
  );
}

// ---------- work a line ----------

type Mode = 'menu' | 'place' | 'match' | 'edit' | 'undo';

export function LineSheet({ receipt, line, onClose }: { receipt: ReceiptDoc; line: ReceiptLine; onClose: () => void }) {
  const { db, productById } = useInventory();
  const actor = useActor();
  const [mode, setMode] = useState<Mode>('menu');
  const [error, setError] = useState<string | null>(null);
  const product = line.productId ? productById.get(line.productId) : undefined;
  const left = remainingUnits(line);
  const cost = unitCost(line);

  async function classify(cls: LineClass) {
    if (!db) return;
    try {
      await classifyLine(db, receipt.id, line, cls);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (mode === 'edit') return <LineEditSheet receiptId={receipt.id} seq={line.seq} line={line} onClose={() => setMode('menu')} />;
  if (mode === 'place' && actor) return <PlaceSheet receipt={receipt} line={line} onClose={onClose} onBack={() => setMode('menu')} />;
  if (mode === 'undo' && actor)
    return <UndoSheet receipt={receipt} line={line} productName={product?.name} onClose={onClose} onBack={() => setMode('menu')} />;
  if (mode === 'match' && actor)
    return (
      <MatchSheet receipt={receipt} line={line} onClose={onClose} onBack={() => setMode('menu')} onPlaceRest={() => setMode('place')} />
    );

  return (
    <Sheet title={line.description || 'Line'} open onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>
        {line.purchaseQty} × {formatMoney(line.actualPriceCents)} = {formatMoney(lineTotal(line))}
        {line.class === 'inventory' &&
          ` · ${line.expectedUnits} usable piece${line.expectedUnits === 1 ? '' : 's'}${cost !== null ? ` at ${formatMoney(cost)} each` : ''}`}
      </p>
      {product && (
        <p style={{ margin: 0 }}>
          Recorded as <strong>{product.name}</strong>: {line.recordedUnits} of {line.expectedUnits} placed.
        </p>
      )}
      {actor && (
        <div className="action-list">
          {line.class === 'inventory' && left > 0 && (
            <>
              <button className="btn" onClick={() => setMode('place')}>
                Place {left} piece{left === 1 ? '' : 's'}
              </button>
              <button className="btn btn--quiet" onClick={() => setMode('match')}>
                Already cataloged from a tote
              </button>
            </>
          )}
          {line.class === 'inventory' && line.recordedUnits === 0 && (
            <>
              <button className="btn btn--quiet" onClick={() => void classify('supplies')}>
                Supplies: business record, not decor
              </button>
              <button className="btn btn--quiet" onClick={() => void classify('personal')}>
                Personal: cross off
              </button>
            </>
          )}
          {line.class !== 'inventory' && (
            <button className="btn btn--quiet" onClick={() => void classify('inventory')}>
              Back to Inventory
            </button>
          )}
          {line.recordedUnits > 0 && (
            <button className="btn btn--quiet" onClick={() => setMode('undo')}>
              Undo placed pieces
            </button>
          )}
          <button className="btn btn--quiet" onClick={() => setMode('edit')}>
            Edit line
          </button>
          {line.recordedUnits === 0 && (
            <button
              className="btn btn--danger"
              onClick={() =>
                db &&
                void deleteLine(db, receipt.id, line)
                  .then(onClose)
                  .catch((e) => setError((e as Error).message))
              }
            >
              Delete line
            </button>
          )}
        </div>
      )}
      {error && <p className="form-error">{error}</p>}
    </Sheet>
  );
}

// ---------- place pieces from a line ----------

function PlaceSheet({
  receipt,
  line,
  onClose,
  onBack,
}: {
  receipt: ReceiptDoc;
  line: ReceiptLine;
  onClose: () => void;
  onBack: () => void;
}) {
  const { db, productById, locationById } = useInventory();
  const actor = useActor();
  const { queue } = useUploads();
  const left = remainingUnits(line);
  const [product, setProduct] = useState<Product | null>(line.productId ? (productById.get(line.productId) ?? null) : null);
  const [creating, setCreating] = useState(false);
  /** New items go in two steps: 1) the item itself, 2) where it goes. */
  const [step, setStep] = useState<'item' | 'where'>('item');
  const [draft, setDraft] = useState<ProductDraft>({ ...EMPTY_DRAFT, name: titleCase(line.description) });
  const [photo, setPhoto] = useState<ProcessedImage | null>(null);
  const [rows, setRows] = useState<Placement[]>([{ locationId: '', qty: left, status: 'available' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string[] | null>(null);

  const total = rows.reduce((n, r) => n + (r.qty || 0), 0);
  const setRow = (i: number, patch: Partial<Placement>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function place() {
    if (!db || !actor) return;
    setError(null);
    if (rows.some((r) => r.qty > 0 && !r.locationId)) return setError('Choose where each group goes.');
    if (total < 1) return setError('Place at least one piece.');
    if (total > left) return setError(`Only ${left} left on this line.`);
    setBusy(true);
    try {
      let productId = product?.id;
      if (!productId) {
        if (!draft.name.trim()) throw new Error('Name the item.');
        productId = await createProduct(db, { ...draft, tracking: draft.categoryId === 'finished-arrangements' ? 'unique' : 'counted' }, newOpId());
        if (photo && queue) await queue.enqueue({ kind: 'product', docId: productId }, photo, 'replace');
      }
      await placeFromLine(db, actor, receipt, line, productId, rows);
      const used = [...new Set(rows.filter((r) => r.qty > 0).map((r) => r.locationId))];
      await Promise.all(used.map((id) => noteToteChange(db, id)));
      setDone(used);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    const totes = done.map((id) => locationById.get(id)).filter((l) => l?.kind === 'tote');
    return (
      <Sheet
        title="Placed"
        open
        onClose={onClose}
        footer={
          <button className="btn" onClick={onClose}>
            Back to checklist
          </button>
        }
      >
        <p className="notice notice--sage" style={{ margin: 0 }}>
          {total} piece{total === 1 ? '' : 's'} recorded. The checklist keeps your place.
        </p>
        {totes.map(
          (t) =>
            t && (
              <div key={t.id} className="check-card" style={{ marginTop: 0 }}>
                <p style={{ marginTop: 0 }}>Putting {locationName(t)} away? Update its photo now; you’ll come right back here.</p>
                <CaptureButton
                  label={`Photo of ${locationName(t)}`}
                  onCaptured={async (img) => {
                    if (!db || !queue) return;
                    await updateLocation(db, t.id, { photoFullness: t.fullness });
                    await queue.enqueue({ kind: 'location', docId: t.id }, img, 'replace');
                  }}
                />
              </div>
            ),
        )}
      </Sheet>
    );
  }

  const naming = creating && !product && step === 'item';
  const placing = Boolean(product) || (creating && step === 'where');
  const footer = (
    <>
      <button
        className="btn btn--quiet"
        onClick={creating && step === 'where' ? () => setStep('item') : creating ? () => setCreating(false) : onBack}
      >
        Back
      </button>
      {naming ? (
        <button className="btn" disabled={!draft.name.trim()} onClick={() => setStep('where')}>
          Next: where it goes
        </button>
      ) : placing ? (
        <button className="btn" disabled={busy} onClick={() => void place()}>
          {busy ? 'Saving…' : `Place ${total}`}
        </button>
      ) : (
        <button className="btn" onClick={() => setCreating(true)}>
          New item
        </button>
      )}
    </>
  );

  return (
    <Sheet title={`Place: ${line.description}`} open onClose={onClose} footer={footer}>
      {!product && !creating && (
        <>
          <ProductPicker initial={line.description} onPick={setProduct} label="Is this an item you’ve cataloged before?" />
        </>
      )}
      {naming && (
        <>
          <p className="step-label">Step 1 of 2 · The item</p>
          {photo?.preview && <PreviewImg blob={photo.preview} />}
          <CaptureButton label={photo ? 'Retake photo' : 'Take photo'} onCaptured={(img) => setPhoto(img)} />
          <ProductFields draft={draft} onChange={setDraft} followSuggestion />
        </>
      )}
      {placing && (
        <>
          {creating && !product && (
            <>
              <p className="step-label">Step 2 of 2 · Where it goes</p>
              <p style={{ margin: 0 }}>
                New item: <strong>{draft.name}</strong>
                {photo ? ' · photo ready' : ' · no photo yet'}
              </p>
            </>
          )}
          {product && (
            <p style={{ margin: 0 }}>
              As <strong>{product.name}</strong>{' '}
              {/* One receipt line can supply several items (v1.1 §5): a mixed pack split by color, size or finish. */}
              <button className="link-button" onClick={() => setProduct(null)}>
                {line.productId && line.recordedUnits > 0 ? 'a different item' : 'change'}
              </button>
            </p>
          )}
          <p className="muted" style={{ margin: 0 }}>
            {left} to place. Split between totes and staging as you put them away.
          </p>
          {rows.map((r, i) => (
            <div key={i} className="placement">
              <Field label={i === 0 ? 'Where' : 'And'}>
                <LocationSelect value={r.locationId} onChange={(id) => setRow(i, { locationId: id })} />
              </Field>
              <div className="placement__row">
                <QtyStepper value={r.qty} min={0} max={left} onChange={(n) => setRow(i, { qty: n })} />
                <select value={r.status} onChange={(e) => setRow(i, { status: e.target.value as Status })} aria-label="Status">
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ))}
          {total < left && (
            <button className="link-button" onClick={() => setRows([...rows, { locationId: '', qty: left - total, status: 'available' }])}>
              + Put some somewhere else
            </button>
          )}
          {total > left && <p className="form-error">That’s {total - left} more than the line has.</p>}
        </>
      )}
      {error && <p className="form-error">{error}</p>}
    </Sheet>
  );
}

// ---------- match a line to pieces already cataloged ----------

function MatchSheet({
  receipt,
  line,
  onClose,
  onBack,
  onPlaceRest,
}: {
  receipt: ReceiptDoc;
  line: ReceiptLine;
  onClose: () => void;
  onBack: () => void;
  onPlaceRest: () => void;
}) {
  const { db, productById } = useInventory();
  const actor = useActor();
  const left = remainingUnits(line);
  const [product, setProduct] = useState<Product | null>(line.productId ? (productById.get(line.productId) ?? null) : null);
  const [units, setUnits] = useState(left);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ matched: number; excess: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function match() {
    if (!db || !actor || !product) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await matchLineToStock(db, actor, receipt, line, product.id, units));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <Sheet
        title="Matched"
        open
        onClose={onClose}
        footer={
          <>
            {result.excess > 0 && result.matched > 0 && (
              <button className="btn btn--quiet" onClick={onPlaceRest}>
                Place the other {result.excess} now
              </button>
            )}
            <button className="btn" onClick={onClose}>
              Back to checklist
            </button>
          </>
        }
      >
        {result.matched > 0 ? (
          <p className="notice notice--sage" style={{ margin: 0 }}>
            {result.matched} piece{result.matched === 1 ? '' : 's'} of {product?.name} now carry this receipt. Nothing was counted twice.
          </p>
        ) : (
          <p className="notice" style={{ margin: 0 }}>
            No pieces of {product?.name} were waiting for a receipt. Gifts, yard-sale finds and old stock are never matched.
          </p>
        )}
        {result.excess > 0 && (
          <p style={{ margin: 0 }}>
            {result.excess} more on the receipt. If they’re in hand, place them now; otherwise they stay on the checklist until they turn
            up.
          </p>
        )}
      </Sheet>
    );
  }

  return (
    <Sheet
      title="Already cataloged"
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={product && !line.productId ? () => setProduct(null) : onBack}>
            Back
          </button>
          {product && (
            <button className="btn" disabled={busy} onClick={() => void match()}>
              {busy ? 'Matching…' : `Match ${units}`}
            </button>
          )}
        </>
      }
    >
      <p className="muted" style={{ margin: 0 }}>
        For pieces you recorded from a tote before this receipt turned up. They gain this receipt’s date, store and price; no stock is
        added.
      </p>
      {!product ? (
        <ProductPicker initial={line.description} onPick={setProduct} />
      ) : (
        <>
          <p style={{ margin: 0 }}>
            <strong>{product.name}</strong> · {product.ownedQty} owned
          </p>
          <Field label="Pieces from this line">
            <QtyStepper value={units} max={left} onChange={setUnits} />
          </Field>
        </>
      )}
      {error && <p className="form-error">{error}</p>}
    </Sheet>
  );
}

function titleCase(s: string): string {
  const t = s.trim();
  if (!t || t !== t.toUpperCase()) return t;
  return t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

function PreviewImg({ blob }: { blob: Blob }) {
  const [url] = useState(() => URL.createObjectURL(blob));
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img className="hero-photo" src={url} alt="New item" style={{ maxHeight: 220 }} />;
}

// ---------- undo what a line placed or matched ----------

function UndoSheet({
  receipt,
  line,
  productName,
  onClose,
  onBack,
}: {
  receipt: ReceiptDoc;
  line: ReceiptLine;
  productName?: string;
  onClose: () => void;
  onBack: () => void;
}) {
  const { db, locationById } = useInventory();
  const actor = useActor();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function undo() {
    if (!db || !actor) return;
    setBusy(true);
    setError(null);
    try {
      await undoLine(db, actor, receipt.id, line);
      onClose();
    } catch (e) {
      setBusy(false);
      if (e instanceof UndoBlocked && e.locationId) {
        const loc = locationById.get(e.locationId);
        const where = loc ? locationName(loc) : 'where they were placed';
        const status = e.status && e.status !== 'available' ? ` as ${STATUS_LABELS[e.status].toLowerCase()}` : '';
        setError(`${e.need} were placed in ${where}${status}, but only ${e.have} are there now. Move them back first, then undo.`);
      } else setError((e as Error).message);
    }
  }

  return (
    <Sheet
      title="Undo placed pieces"
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onBack}>
            Back
          </button>
          <button className="btn btn--danger" disabled={busy} onClick={() => void undo()}>
            {busy ? 'Undoing…' : `Undo ${line.recordedUnits} piece${line.recordedUnits === 1 ? '' : 's'}`}
          </button>
        </>
      }
    >
      <p style={{ margin: 0 }}>
        Takes the {line.recordedUnits} piece{line.recordedUnits === 1 ? '' : 's'} recorded from{' '}
        <strong>{line.description || 'this line'}</strong>
        {productName && productName !== line.description ? ` (${productName})` : ''} back out of inventory, so the line can be fixed and
        placed again or deleted.
      </p>
      <p className="muted" style={{ margin: 0 }}>
        Pieces placed in totes or staging leave those spots. Pieces matched to stock already cataloged stay put and go back to unknown
        source. The item itself stays in your catalog, and the history keeps a record of both steps.
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </Sheet>
  );
}
