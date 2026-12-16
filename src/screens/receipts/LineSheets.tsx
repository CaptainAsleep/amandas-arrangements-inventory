import { useEffect, useMemo, useState } from 'react';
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
import { ProductPicker, ProductStrip } from '../../ui/ProductPicker';
import { StoredImage } from '../../media/StoredImage';
import { itemNumberMatches, nameMatches } from '../../domain/matching';
import { useAllLines, useReceipts } from './useReceipt';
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

type Mode = 'menu' | 'new' | 'existing' | 'match' | 'edit' | 'undo';

/** What the receipt says about a line, kept in view while Amanda works (Dec 15 §2). */
function Printed({ line, onUse }: { line: ReceiptLine; onUse?: () => void }) {
  return (
    <p className="printed">
      <span className="printed__label">On the receipt</span>
      <span className="printed__text">
        {line.description || '(no description)'}
        {line.itemNumber ? ` · #${line.itemNumber}` : ''}
      </span>
      <span className="printed__meta">
        {line.purchaseQty} × {formatMoney(line.actualPriceCents)}
        {line.regularPriceCents ? ` (reg. ${formatMoney(line.regularPriceCents)})` : ''} = {formatMoney(lineTotal(line))}
      </span>
      {onUse && line.description && (
        <button type="button" className="link-button printed__use" onClick={onUse}>
          Use as name
        </button>
      )}
    </p>
  );
}

/** Items this store's printed item number was recorded as before (never applied automatically). */
function useLineMatches(receipt: ReceiptDoc, line: ReceiptLine) {
  const { db, productById } = useInventory();
  const receipts = useReceipts(db);
  const lines = useAllLines(db);
  return useMemo(
    () => itemNumberMatches(line, receipt.retailer, receipts ?? [], lines, productById),
    [line, receipt.retailer, receipts, lines, productById],
  );
}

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
  if ((mode === 'new' || mode === 'existing') && actor)
    return <PlaceSheet key={mode} receipt={receipt} line={line} start={mode} onClose={onClose} onBack={() => setMode('menu')} />;
  if (mode === 'undo' && actor)
    return <UndoSheet receipt={receipt} line={line} productName={product?.name} onClose={onClose} onBack={() => setMode('menu')} />;
  if (mode === 'match' && actor)
    return <MatchSheet receipt={receipt} line={line} onClose={onClose} onBack={() => setMode('menu')} onPlaceRest={() => setMode('new')} />;

  const pieces = `${left} piece${left === 1 ? '' : 's'}`;
  return (
    <Sheet title={product?.name ?? (line.description || 'Line')} open onClose={onClose}>
      <Printed line={line} />
      {line.class === 'inventory' && (
        <p className="muted" style={{ margin: 0 }}>
          {line.expectedUnits} usable piece{line.expectedUnits === 1 ? '' : 's'}
          {cost !== null ? ` at ${formatMoney(cost)} each` : ''}
          {line.recordedUnits > 0 ? ` · ${line.recordedUnits} recorded, ${left} to go` : ''}
        </p>
      )}
      {actor && line.class === 'inventory' && left > 0 && (
        <div className="choices" role="group" aria-label="What is this?">
          <button className="choice" onClick={() => setMode('new')}>
            <strong>Add new item</strong>
            <span>First time buying it. Create the item and put {pieces} away.</span>
          </button>
          <button className="choice" onClick={() => setMode('existing')}>
            <strong>Add to existing item</strong>
            <span>More of something already in inventory. Adds {pieces} to it.</span>
          </button>
          <button className="choice" onClick={() => setMode('match')}>
            <strong>Link to pieces already counted</strong>
            <span>You counted these exact pieces before this receipt. Adds the purchase details, not more pieces.</span>
          </button>
        </div>
      )}
      {actor && (
        <div className="more-actions" role="group" aria-label="Other actions">
          {line.class === 'inventory' && line.recordedUnits === 0 && (
            <>
              <button className="text-btn" onClick={() => void classify('supplies')}>
                Supplies
              </button>
              <button className="text-btn" onClick={() => void classify('personal')}>
                Personal
              </button>
            </>
          )}
          {line.class !== 'inventory' && (
            <button className="text-btn" onClick={() => void classify('inventory')}>
              Back to Inventory
            </button>
          )}
          {line.recordedUnits > 0 && (
            <button className="text-btn" onClick={() => setMode('undo')}>
              Undo placed pieces
            </button>
          )}
          <button className="text-btn" onClick={() => setMode('edit')}>
            Edit line
          </button>
          {line.recordedUnits === 0 && (
            <button
              className="text-btn text-btn--danger"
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
      {line.class === 'inventory' && line.recordedUnits === 0 && actor && (
        <p className="muted more-actions__hint">Supplies: a business record, not decor. Personal: crossed off.</p>
      )}
      {error && <p className="form-error">{error}</p>}
    </Sheet>
  );
}

// ---------- add pieces from a line: a new item, or more of an existing one ----------

function PlaceSheet({
  receipt,
  line,
  start,
  onClose,
  onBack,
}: {
  receipt: ReceiptDoc;
  line: ReceiptLine;
  start: 'new' | 'existing';
  onClose: () => void;
  onBack: () => void;
}) {
  const { db, products, productById, locationById } = useInventory();
  const actor = useActor();
  const { queue } = useUploads();
  const left = remainingUnits(line);
  const matches = useLineMatches(receipt, line);
  /** Which path Amanda is on; a name suggestion can switch "new" to "existing" without losing what she typed. */
  const [path, setPath] = useState<'new' | 'existing'>(start);
  const [product, setProduct] = useState<Product | null>(null);
  const [step, setStep] = useState<'item' | 'where'>('item');
  const [draft, setDraft] = useState<ProductDraft>(EMPTY_DRAFT);
  const [photo, setPhoto] = useState<ProcessedImage | null>(null);
  const [rows, setRows] = useState<Placement[]>([{ locationId: '', qty: left, status: 'available' }]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ total: number; locations: string[]; name: string } | null>(null);

  // Each step opens at its top.
  useEffect(() => {
    document.querySelector('.sheet__body')?.scrollTo({ top: 0 });
  }, [step, path, product, done]);

  const total = rows.reduce((n, r) => n + (r.qty || 0), 0);
  const setRow = (i: number, patch: Partial<Placement>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const filled = rows.filter((r) => r.qty > 0);
  // Checked live, shown only once Amanda has tried to place (Dec 15 §6); fixing it clears it.
  const problem =
    total < 1
      ? 'Place at least one piece.'
      : filled.some((r) => !r.locationId)
        ? filled.length === 1
          ? 'Choose a storage location.'
          : 'Choose a storage location for each group.'
        : total > left
          ? `Only ${left} left on this line.`
          : null;

  const name = path === 'existing' ? (product?.name ?? '') : draft.name.trim();
  const usedBefore = [...new Set([...(line.productIds ?? []), ...(line.productId ? [line.productId] : [])])]
    .map((id) => productById.get(id))
    .filter((p): p is Product => Boolean(p));
  const suggestions = [...usedBefore, ...matches.products.filter((p) => !usedBefore.some((u) => u.id === p.id))];
  const typedMatches = path === 'new' ? nameMatches(draft.name, products).filter((p) => !suggestions.some((s) => s.id === p.id)) : [];

  function useExisting(p: Product) {
    setPath('existing');
    setProduct(p);
    setStep('where');
  }

  async function place() {
    if (!db || !actor) return;
    setTried(true);
    setError(null);
    if (problem) return;
    setBusy(true);
    try {
      let productId = product?.id;
      if (path === 'new') {
        if (!draft.name.trim()) throw new Error('Name the item.');
        productId = await createProduct(db, { ...draft, tracking: draft.categoryId === 'finished-arrangements' ? 'unique' : 'counted' }, newOpId());
        if (photo && queue) await queue.enqueue({ kind: 'product', docId: productId }, photo, 'replace');
      }
      if (!productId) throw new Error('Choose the item.');
      await placeFromLine(db, actor, receipt, line, productId, rows);
      const used = [...new Set(filled.map((r) => r.locationId))];
      await Promise.all(used.map((id) => noteToteChange(db, id, { added: true })));
      setDone({ total, locations: used, name });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    const where = done.locations.map((id) => locationById.get(id)).filter((l): l is NonNullable<typeof l> => Boolean(l));
    const totes = where.filter((l) => l.kind === 'tote');
    return (
      <Sheet
        title={done.name}
        open
        onClose={onClose}
        footer={
          <button className="btn" onClick={onClose}>
            Back to checklist
          </button>
        }
      >
        <p className="notice notice--sage" style={{ margin: 0 }} role="status">
          ✓ {done.total} piece{done.total === 1 ? '' : 's'} placed in {where.map((l) => locationName(l)).join(' and ')}.
        </p>
        {/* Optional, never in the way: update a tote's photo when it's packed (Dec 15 §7). */}
        {totes.map((t) => (
          <details key={t.id} className="photo-later">
            <summary>Update {locationName(t)} photo</summary>
            <CaptureButton
              label={`Photo of ${locationName(t)}`}
              onCaptured={async (img) => {
                if (!db || !queue) return;
                await updateLocation(db, t.id, { photoFullness: t.fullness });
                await queue.enqueue({ kind: 'location', docId: t.id }, img, 'replace');
              }}
            />
          </details>
        ))}
      </Sheet>
    );
  }

  const picking = path === 'existing' && !product;
  const naming = path === 'new' && step === 'item';
  const placing = !picking && !naming;
  const title = picking ? 'Add to existing item' : naming ? (draft.name.trim() ? draft.name.trim() : 'Add new item') : name || 'Where it goes';

  const back = () => {
    if (placing && path === 'existing' && start === 'new') {
      // Came from the new-item form via a suggestion: go back to it, as typed.
      setPath('new');
      setProduct(null);
      setStep('item');
    } else if (placing && path === 'existing') setProduct(null);
    else if (placing) setStep('item');
    else onBack();
  };

  const footer = (
    <>
      <button className="btn btn--quiet" onClick={back}>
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
      ) : null}
    </>
  );

  return (
    <Sheet title={title} open onClose={onClose} footer={footer}>
      {picking && (
        <>
          <Printed line={line} />
          <ProductPicker
            onPick={setProduct}
            label="Which item is it?"
            suggested={suggestions}
            suggestedLabel={usedBefore.length ? 'Used for this line' : `Recorded before at ${receipt.retailer} as #${line.itemNumber}`}
          />
        </>
      )}
      {naming && (
        <>
          <p className="step-label">Step 1 of 2 · The item</p>
          {photo?.preview && <PreviewImg blob={photo.preview} />}
          <CaptureButton label={photo ? 'Retake photo' : 'Take photo'} onCaptured={(img) => setPhoto(img)} />
          <ProductFields
            draft={draft}
            onChange={setDraft}
            followSuggestion
            afterName={
              <>
                <Printed line={line} onUse={() => setDraft({ ...draft, name: titleCase(line.description) })} />
                {matches.generic && line.itemNumber && (
                  <p className="muted suggest__quiet">
                    #{line.itemNumber} is a department number at {receipt.retailer}, used for many different items.
                  </p>
                )}
                <ProductStrip
                  label={usedBefore.length ? 'Already used for this line. Add to it instead?' : `Bought before at ${receipt.retailer} as #${line.itemNumber}. Same item?`}
                  products={suggestions}
                  onPick={useExisting}
                  action="Add to"
                />
                <ProductStrip label="Already have one of these?" products={typedMatches} onPick={useExisting} action="Add to" />
              </>
            }
          />
        </>
      )}
      {placing && (
        <>
          {path === 'new' ? (
            <>
              <p className="step-label">Step 2 of 2 · Where it goes</p>
              <p style={{ margin: 0 }}>
                New item: <strong>{draft.name}</strong>
                {photo ? ' · photo ready' : ' · no photo yet'}
              </p>
            </>
          ) : (
            product && (
              <div className="chosen-item">
                <StoredImage path={product.photo?.thumb} alt="" />
                <span>
                  Adding to <strong>{product.name}</strong>
                  <span className="muted"> · {product.ownedQty} owned</span>
                </span>
                {/* One receipt line can supply several items (v1.1 §5): a mixed pack split by color, size or finish. */}
                <button type="button" className="link-button" onClick={() => setProduct(null)}>
                  {line.recordedUnits > 0 ? 'a different item' : 'change'}
                </button>
              </div>
            )
          )}
          <p className="muted" style={{ margin: 0 }}>
            {left} to place.{left > 1 ? ' Split between totes and staging as you put them away.' : ''}
          </p>
          {rows.map((r, i) => (
            <div key={i} className="placement">
              <Field label={i === 0 ? 'Where' : 'And'}>
                <LocationSelect value={r.locationId} onChange={(id) => setRow(i, { locationId: id })} allowCreate />
              </Field>
              <div className="placement__row">
                <QtyStepper value={r.qty} min={0} max={left} onChange={(n) => setRow(i, { qty: n })} />
                <select value={r.status} onChange={(e) => setRow(i, { status: e.target.value as Status })} aria-label="Status">
                  {STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {STATUS_LABELS[st]}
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
          {tried && problem && (
            <p className="form-error" role="alert">
              {problem}
            </p>
          )}
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}

// ---------- link a line to pieces counted before the receipt ----------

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
  const { db } = useInventory();
  const actor = useActor();
  const left = remainingUnits(line);
  const matches = useLineMatches(receipt, line);
  const [product, setProduct] = useState<Product | null>(null);
  const [units, setUnits] = useState(left);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ matched: number; excess: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.querySelector('.sheet__body')?.scrollTo({ top: 0 });
  }, [product, result]);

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
        title={product?.name ?? 'Linked'}
        open
        onClose={onClose}
        footer={
          <>
            {result.excess > 0 && result.matched > 0 && (
              <button className="btn btn--quiet" onClick={onPlaceRest}>
                Add the other {result.excess} as a new item
              </button>
            )}
            <button className="btn" onClick={onClose}>
              Back to checklist
            </button>
          </>
        }
      >
        {result.matched > 0 ? (
          <p className="notice notice--sage" style={{ margin: 0 }} role="status">
            ✓ {result.matched} piece{result.matched === 1 ? '' : 's'} of {product?.name} now carry this receipt. Nothing was counted twice.
          </p>
        ) : (
          <p className="notice" style={{ margin: 0 }}>
            No pieces of {product?.name} were waiting for a receipt. Gifts, yard-sale finds and old stock are never linked.
          </p>
        )}
        {result.excess > 0 && (
          <p style={{ margin: 0 }}>
            {result.excess} more on the receipt. If they’re in hand, add them now; otherwise they stay on the checklist until they turn up.
          </p>
        )}
      </Sheet>
    );
  }

  return (
    <Sheet
      title={product ? product.name : 'Link to pieces already counted'}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={product ? () => setProduct(null) : onBack}>
            Back
          </button>
          {product && (
            <button className="btn" disabled={busy} onClick={() => void match()}>
              {busy ? 'Linking…' : `Link ${units}`}
            </button>
          )}
        </>
      }
    >
      <Printed line={line} />
      <p className="muted" style={{ margin: 0 }}>
        For pieces you counted in a tote or staging area before this receipt turned up. They gain this receipt’s store, date and price; no
        pieces are added.
      </p>
      {!product ? (
        <ProductPicker onPick={setProduct} label="Which item are they?" suggested={matches.products} suggestedLabel={`Recorded before at ${receipt.retailer} as #${line.itemNumber}`} />
      ) : (
        <>
          <div className="chosen-item">
            <StoredImage path={product.photo?.thumb} alt="" />
            <span>
              <strong>{product.name}</strong>
              <span className="muted"> · {product.ownedQty} owned</span>
            </span>
          </div>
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
