import { useEffect, useMemo, useState } from 'react';
import { useInventory } from '../../data/InventoryProvider';
import { locationName, type Product } from '../../data/model';
import { addLine, correctionNeedsUndo, correctLine, removeLine, type Placement, type ReceiptDoc } from '../../data/receiptOps';
import { classifyTask, matchTaskToStock, placeFromTask, rejoinAuto, separateTask, splitTask, undoTask } from '../../data/taskOps';
import { noteToteChange } from '../../data/ops';
import { formatMoney, lineTotal, needsOverlapReview, parseMoney, unitCost, type ReceiptLine } from '../../domain/receipts';
import { normSku, storeSetting, type CatalogTask, type StoredTask } from '../../domain/tasks';
import { plural } from '../../lib/format';
import { createProduct, newOpId, UndoBlocked } from '../../domain/stock';
import { STATUSES, STATUS_LABELS, isArrangementId, type Status } from '../../domain/types';
import { useActor, useAuth } from '../../lib/auth';
import { CaptureButton } from '../../media/CaptureButton';
import { useUploads } from '../../media/UploadsProvider';
import type { ProcessedImage } from '../../media/process';
import { ProductPicker, ProductStrip } from '../../ui/ProductPicker';
import { StoredImage } from '../../media/StoredImage';
import { itemNumberMatches, nameMatches } from '../../domain/matching';
import { useAllLines, useReceipts, useStoreSettings } from './useReceipt';
import { Sheet } from '../../ui/Sheet';
import { useToast } from '../../ui/Toast';
import { Field, QtyStepper } from '../../ui/controls';
import { LocationSelect } from '../../ui/pickers';
import { EMPTY_DRAFT, ProductFields, type ProductDraft } from '../ProductFields';

// ---------- add / correct a line ----------

/**
 * Adds a line, or corrects one that was read or typed wrong: quantity up or
 * down, prices, usable pieces, or delete it outright. If pieces from the line
 * were already placed and the correction changes its pieces or money, saving
 * takes those pieces back out first so they can be placed again at the right
 * price (Michael, Dec 16).
 */
export function LineEditSheet({
  receiptId,
  seq,
  line,
  inSplit = false,
  linkedIds = [],
  onClose,
  onDeleted,
}: {
  receiptId: string;
  seq: number;
  line?: ReceiptLine;
  /** The line is split into portions: its usable pieces can't change until the split is separated. */
  inSplit?: boolean;
  /** The items the line was put with, shown so a missing photo can be added here. */
  linkedIds?: string[];
  onClose: () => void;
  /** After the line is deleted (the task it belonged to may be gone). Defaults to onClose. */
  onDeleted?: () => void;
}) {
  const { db } = useInventory();
  const actor = useActor();
  const toast = useToast();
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
  // Pieces follow the quantity unless they were already set differently (two 50-packs = 100).
  const [unitsTouched, setUnitsTouched] = useState(line ? line.expectedUnits !== line.purchaseQty : false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<null | 'undo' | 'delete'>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF({ ...f, [k]: e.target.value });
    setConfirm(null);
  };
  const recorded = line?.recordedUnits ?? 0;
  const [initial] = useState(() => JSON.stringify({ f, qty, units }));
  const dirty = JSON.stringify({ f, qty, units }) !== initial;

  function build() {
    const money = {
      actualPriceCents: parseMoney(f.actual),
      regularPriceCents: parseMoney(f.regular),
      lineDiscountCents: parseMoney(f.discount),
      lineTotalCents: parseMoney(f.total),
    };
    if (Object.values(money).some((v) => Number.isNaN(v))) return 'Check the amounts: numbers only, like 11.99.';
    if (!f.description.trim()) return 'Describe the line as printed.';
    if (inSplit && line && units !== line.expectedUnits) return 'This line is split into different items. Undo the split before changing its pieces.';
    return { description: f.description.trim(), itemNumber: f.itemNumber.trim(), purchaseQty: qty, expectedUnits: units, ...money };
  }

  async function save(another: boolean) {
    if (!db) return;
    const data = build();
    if (typeof data === 'string') return setError(data);
    setError(null);
    if (line && correctionNeedsUndo(line, data) && confirm !== 'undo') return setConfirm('undo');
    setBusy(true);
    try {
      if (line) {
        const back = await correctLine(db, actor, receiptId, line, data);
        if (back > 0) toast({ text: `Line corrected. ${plural(back, 'placed piece')} came back out; place ${plural(units, 'piece')} again.` });
      } else await addLine(db, receiptId, seq, { ...data, class: 'inventory' });
    } catch (e) {
      setBusy(false);
      return setError(undoMessage(e));
    }
    setBusy(false);
    if (another && !line) {
      setF({ description: '', itemNumber: '', actual: '', regular: '', discount: '', total: '' });
      setQty(1);
      setUnits(1);
      setUnitsTouched(false);
      setError(null);
    } else onClose();
  }

  async function remove() {
    if (!db || !line) return;
    if (confirm !== 'delete') return setConfirm('delete');
    setBusy(true);
    setError(null);
    try {
      const back = await removeLine(db, actor, receiptId, line);
      toast({ text: back > 0 ? `Line deleted. ${plural(back, 'placed piece')} came back out of inventory.` : 'Line deleted.' });
      (onDeleted ?? onClose)();
    } catch (e) {
      setBusy(false);
      setError(undoMessage(e));
    }
  }

  const preview = lineTotal({
    lineTotalCents: parseMoney(f.total) ?? null,
    actualPriceCents: parseMoney(f.actual) ?? null,
    purchaseQty: qty,
    lineDiscountCents: parseMoney(f.discount) ?? null,
  });
  const qtyChanged = line && qty !== line.purchaseQty;

  return (
    <Sheet
      title={line ? 'Correct line' : 'Add line'}
      open
      onClose={onClose}
      footer={
        <>
          {line && (
            <button className="btn btn--quiet btn--danger-text line-edit__delete" disabled={busy} onClick={() => void remove()}>
              {confirm === 'delete' ? 'Yes, delete line' : 'Delete line'}
            </button>
          )}
          <button className="btn btn--quiet" disabled={busy} onClick={onClose}>
            {dirty ? 'Discard changes' : 'Cancel'}
          </button>
          {!line && (
            <button className="btn btn--quiet" disabled={busy} onClick={() => void save(true)}>
              Save &amp; add another
            </button>
          )}
          <button className={confirm === 'undo' ? 'btn btn--danger' : 'btn'} disabled={busy} onClick={() => void save(false)}>
            {busy ? 'Saving…' : confirm === 'undo' ? `Take back ${plural(recorded, 'piece')} and save` : 'Save'}
          </button>
        </>
      }
    >
      {line && (
        <p className="muted" style={{ margin: 0 }}>
          Fix anything that was read wrong. The quantity can go up or down
          {recorded > 0 ? `. ${plural(recorded, 'piece')} from this line ${recorded === 1 ? 'is' : 'are'} already placed` : ''}.
        </p>
      )}
      <LinkedItems ids={linkedIds} />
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
              setConfirm(null);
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
      <Field
        label="Line total as printed ($)"
        hint={
          qtyChanged && f.total
            ? 'The printed total stays as it is. Change it too if it was read wrong, or clear it to calculate.'
            : `Leave empty to calculate${preview !== null ? `: ${formatMoney(preview)}` : ''}.`
        }
      >
        <input type="text" inputMode="decimal" value={f.total} onChange={set('total')} />
      </Field>
      <Field label="Usable pieces" hint="Two 50-packs = 100 ornaments. An intact bouquet = 1.">
        <QtyStepper
          value={units}
          min={1}
          onChange={(n) => {
            setUnits(n);
            setUnitsTouched(true);
            setConfirm(null);
          }}
        />
      </Field>
      {confirm === 'undo' && (
        <p className="notice notice--warn" style={{ margin: 0 }}>
          {plural(recorded, 'piece')} from this line {recorded === 1 ? 'is' : 'are'} already placed, priced from the old figures. Saving takes{' '}
          {recorded === 1 ? 'it' : 'them'} back out of inventory, then you place {plural(units, 'piece')} again at the corrected price. The item stays in
          your catalog.
        </p>
      )}
      {confirm === 'delete' && (
        <p className="notice notice--warn" style={{ margin: 0 }}>
          {recorded > 0
            ? `Deleting takes the ${plural(recorded, 'piece')} placed from this line back out of inventory, then removes the line. The item stays in your catalog.`
            : 'Remove this line from the receipt? Tap Yes, delete line to confirm.'}
        </p>
      )}
      {error && <p className="form-error">{error}</p>}
    </Sheet>
  );
}

/** Undo refusals say where the pieces were expected, in her words. */
function undoMessage(e: unknown): string {
  if (e instanceof UndoBlocked && e.have < e.need)
    return `${e.need} pieces were placed from this line, but only ${e.have} are still where they went. Move them back first, then try again.`;
  return (e as Error).message;
}

// ---------- work a cataloging task ----------

type Mode = 'menu' | 'new' | 'existing' | 'match' | 'undo' | 'split' | { edit: string };

/** What the receipt says, kept in view while Amanda works (Dec 15 §2): one line as printed, or a task's totals. */
function Printed({ task, onUse }: { task: CatalogTask; onUse?: () => void }) {
  const line = task.lines[0]!;
  if (task.kind === 'line') {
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
  return (
    <div className="printed">
      <span className="printed__label">
        {task.kind === 'split' ? 'On the receipt' : task.kind === 'auto' ? 'Combined from the receipt' : 'Combined by you'}
      </span>
      <span className="printed__text">
        {task.description || '(no description)'}
        {skuOf(task) ? ` · #${skuOf(task)}` : ''}
      </span>
      <span className="printed__meta">{taskMeta(task)}</span>
      <TaskLines task={task} />
      {onUse && task.description && (
        <button type="button" className="link-button printed__use" onClick={onUse}>
          Use as name
        </button>
      )}
    </div>
  );
}

/** The receipt lines underneath a task, with their own figures (brief §5: expandable). */
export function TaskLines({ task, onEdit, open = false }: { task: CatalogTask; onEdit?: (line: ReceiptLine) => void; open?: boolean }) {
  if (task.lines.length < 2 && task.kind !== 'split') return null;
  return (
    <details className="task-lines" open={open || undefined}>
      <summary>
        {task.lines.length === 1 ? '1 receipt line' : `${task.lines.length} receipt lines`}
      </summary>
      <ul>
        {task.lines.map((l) => (
          <li key={l.id}>
            <span>
              {l.purchaseQty} × {formatMoney(l.actualPriceCents)}
              {l.regularPriceCents ? ` (reg. ${formatMoney(l.regularPriceCents)})` : ''}
              {l.lineDiscountCents ? ` − ${formatMoney(l.lineDiscountCents)}` : ''} = {formatMoney(lineTotal(l))}
              {l.expectedUnits !== l.purchaseQty ? ` · ${l.expectedUnits} pieces` : ''}
              <span className="muted"> · line {l.seq}{l.recordedUnits ? ` · ${l.recordedUnits} placed` : ''}</span>
            </span>
            {onEdit && (
              <button type="button" className="text-btn" onClick={() => onEdit(l)}>
                Correct
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function skuOf(task: CatalogTask): string {
  const skus = new Set(task.lines.map((l) => l.itemNumber).filter(Boolean));
  return skus.size === 1 ? [...skus][0]! : '';
}

/** "6 pieces · $4.68 total paid · $11.94 regular retail" */
export function taskMeta(task: CatalogTask): string {
  const parts: string[] = [];
  if (task.kind === 'split') {
    // Its own item, with its own count and money; the shared receipt line is only where it came from.
    parts.push(plural(task.units, 'piece'));
    if (task.paidCents !== null) parts.push(`${formatMoney(task.paidCents)} paid`);
    if (task.regularCents !== null && task.regularCents !== task.paidCents) parts.push(`${formatMoney(task.regularCents)} regular retail`);
    parts.push(`split from ${task.lines.reduce((n, l) => n + l.expectedUnits, 0)}`);
  } else {
    parts.push(plural(task.units, 'piece'));
    if (task.paidCents !== null) parts.push(`${formatMoney(task.paidCents)} total paid`);
    if (task.regularCents !== null && task.regularCents !== task.paidCents) parts.push(`${formatMoney(task.regularCents)} regular retail`);
  }
  // The number of receipt lines is the expandable list's own label (TaskLines).
  return parts.join(' · ');
}

/** Items this store's printed item number was recorded as before (never applied automatically). */
function useLineMatches(receipt: ReceiptDoc, task: CatalogTask) {
  const { db, productById } = useInventory();
  const receipts = useReceipts(db);
  const lines = useAllLines(db);
  const stores = useStoreSettings(db);
  const line = task.lines[0]!;
  const mode = storeSetting(receipt.retailer, stores).itemNumbers;
  return useMemo(() => {
    // A department code says nothing about which product it was (brief §6): one quiet note, no suggestions.
    if (mode === 'department') return { products: [], generic: Boolean(line.itemNumber) };
    return itemNumberMatches(line, receipt.retailer, receipts ?? [], lines, productById);
  }, [mode, line, receipt.retailer, receipts, lines, productById]);
}

export function TaskSheet({
  receipt,
  task,
  stored,
  onClose,
  onReview,
}: {
  receipt: ReceiptDoc;
  task: CatalogTask;
  /** All the receipt's stored tasks (a split's siblings). */
  stored: StoredTask[];
  onClose: () => void;
  /** Open the overlap comparison for one of the task's lines. */
  onReview: (lineId: string) => void;
}) {
  const { db, productById } = useInventory();
  const actor = useActor();
  const [mode, setMode] = useState<Mode>('menu');
  const [error, setError] = useState<string | null>(null);
  const product = task.productIds.length ? productById.get(task.productIds[0]!) : undefined;
  const left = task.remaining;
  const line = task.lines[0]!;
  const single = task.kind === 'line';
  const reviewLine = task.lines.find(needsOverlapReview);

  async function run(f: () => Promise<unknown>, close = true) {
    try {
      setError(null);
      await f();
      if (close) onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (typeof mode === 'object') {
    const l = task.lines.find((x) => x.id === mode.edit);
    if (l)
      return (
        <LineEditSheet receiptId={receipt.id} seq={l.seq} line={l} inSplit={task.kind === 'split'} onClose={() => setMode('menu')} onDeleted={onClose} />
      );
  }
  if ((mode === 'new' || mode === 'existing') && actor)
    return <PlaceSheet key={mode} receipt={receipt} task={task} start={mode} onClose={onClose} onBack={() => setMode('menu')} />;
  if (mode === 'undo' && actor)
    return <UndoSheet receipt={receipt} task={task} productName={product?.name} onClose={onClose} onBack={() => setMode('menu')} />;
  if (mode === 'match' && actor)
    return <MatchSheet receipt={receipt} task={task} onClose={onClose} onBack={() => setMode('menu')} onPlaceRest={() => setMode('new')} />;
  if (mode === 'split') return <SplitSheet receipt={receipt} task={task} onClose={onClose} onBack={() => setMode('menu')} />;

  const pieces = plural(left, 'piece');
  const title = taskTitle(task, product?.name);
  return (
    <Sheet title={title} open onClose={onClose}>
      <Printed task={task} />
      <LinkedItems ids={task.productIds} />
      {actor && db && single && (
        <div className="line-fix">
          <span className="muted">Wrong count or price on the receipt?</span>
          <button className="btn btn--small btn--quiet" onClick={() => setMode({ edit: line.id })}>
            Correct line
          </button>
        </div>
      )}
      {task.cls === 'inventory' && (
        <p className="muted" style={{ margin: 0 }}>
          {plural(task.units, 'usable piece')}
          {single && unitCost(line) !== null ? ` at ${formatMoney(unitCost(line))} each` : ''}
          {!single && task.paidCents !== null && task.units > 0 && task.kind !== 'split'
            ? ` · about ${formatMoney(Math.round(task.paidCents / task.units))} each on average`
            : ''}
          {task.recorded > 0 ? ` · ${task.recorded} recorded, ${left} to go` : ''}
        </p>
      )}
      {task.splitStale && (
        <p className="notice notice--warn" style={{ margin: 0 }}>
          The pieces on these lines changed after splitting. Separate the split and split it again.
        </p>
      )}
      {reviewLine && (
        <div className="notice notice--warn" style={{ margin: 0 }}>
          <p style={{ margin: 0 }}>
            A line here may be the same printed line read twice from overlapping photos. Decide before placing pieces.
          </p>
          <button className="btn btn--small" style={{ marginTop: '0.5rem' }} onClick={() => onReview(reviewLine.id)}>
            Compare photos
          </button>
        </div>
      )}
      {actor && task.cls === 'inventory' && left > 0 && !reviewLine && (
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
      {actor && db && (
        <div className="more-actions" role="group" aria-label="Other actions">
          {task.cls === 'inventory' && task.recorded === 0 && task.kind !== 'split' && (
            <>
              <button className="text-btn" onClick={() => void run(() => classifyTask(db, receipt.id, task, 'supplies'))}>
                Supplies
              </button>
              <button className="text-btn" onClick={() => void run(() => classifyTask(db, receipt.id, task, 'personal'))}>
                Personal
              </button>
            </>
          )}
          {task.cls !== 'inventory' && task.kind !== 'split' && (
            <button className="text-btn" onClick={() => void run(() => classifyTask(db, receipt.id, task, 'inventory'))}>
              Back to Inventory
            </button>
          )}
          {task.recorded > 0 && (
            <button className="text-btn" onClick={() => setMode('undo')}>
              Undo placed pieces
            </button>
          )}
          {task.cls === 'inventory' && left >= 2 && !reviewLine && (
            <button className="text-btn" onClick={() => setMode('split')}>
              Split into different items
            </button>
          )}
          {single && line.itemNumber && (receipt.autoOff ?? []).includes(normSku(line.itemNumber)) && (
            <button className="text-btn" onClick={() => void run(() => rejoinAuto(db, receipt.id, line.itemNumber))}>
              Combine the #{line.itemNumber} lines again
            </button>
          )}
          {task.kind !== 'line' && (
            <button className="text-btn" onClick={() => void run(() => separateTask(db, receipt, task, stored))}>
              {task.kind === 'split' ? 'Undo the split' : 'Separate into receipt lines'}
            </button>
          )}
        </div>
      )}
      {!single && actor && (
        <>
          <p className="muted line-fix__hint">Wrong count or price on a receipt line? Tap Correct next to it.</p>
          <TaskLines task={task} open onEdit={(l) => setMode({ edit: l.id })} />
        </>
      )}
      {task.cls === 'inventory' && task.recorded === 0 && actor && task.kind !== 'split' && (
        <p className="muted more-actions__hint">Supplies: a business record, not decor. Personal: crossed off.</p>
      )}
      {error && <p className="form-error">{error}</p>}
    </Sheet>
  );
}

/**
 * The items this line was put with, photo first (Michael, Dec 20): checking a
 * cataloged receipt means seeing that the pinecone pick on the line is the
 * pinecone pick in the photo, without going off to the item and back.
 */
function LinkedItems({ ids }: { ids: string[] }) {
  const { productById } = useInventory();
  const items = ids.map((id) => productById.get(id)).filter((p): p is Product => Boolean(p));
  if (!items.length) return null;
  return (
    <div className="linked-items">
      <span className="printed__label">{items.length === 1 ? 'Put with this item' : `Put with ${items.length} items`}</span>
      {items.map((p) => (
        <LinkedItem key={p.id} p={p} />
      ))}
    </div>
  );
}

/** One linked item. Without a photo, it can be given one here, not only from its own page (Michael, Dec 28). */
function LinkedItem({ p }: { p: Product }) {
  const { canEdit } = useAuth();
  const { queue, summary } = useUploads();
  const [localPhoto, setLocalPhoto] = useState<string | null>(null);

  // A photo just taken shows right away, while it uploads.
  useEffect(() => {
    if (queue) void queue.localPreviewFor({ kind: 'product', docId: p.id }).then(setLocalPhoto);
  }, [queue, summary, p.id]);

  return (
    <div className="linked-item">
      <StoredImage path={p.photo?.preview ?? p.photo?.thumb} localUrl={localPhoto} alt={p.name} className="linked-item__photo" />
      <span className="linked-item__name">{p.name}</span>
      <span className="muted linked-item__meta">
        {p.ownedQty} owned{p.photo ? '' : localPhoto ? ' · saving photo' : ' · no photo yet'}
      </span>
      {canEdit && queue && !p.photo && !localPhoto && (
        <CaptureButton
          className="linked-item__capture"
          onCaptured={(img) => queue.enqueue({ kind: 'product', docId: p.id }, img, 'replace').then(() => undefined)}
        />
      )}
    </div>
  );
}

export function taskTitle(task: CatalogTask, productName?: string): string {
  // Before it has an item, a split part goes by the note she gave it ("Teal").
  return productName ?? (task.label || task.description || 'Line');
}

// ---------- split a task into different items (§8) ----------

function SplitSheet({ receipt, task, onClose, onBack }: { receipt: ReceiptDoc; task: CatalogTask; onClose: () => void; onBack: () => void }) {
  const { db } = useInventory();
  const total = task.remaining;
  const [rows, setRows] = useState<{ units: number; label: string }[]>(() => [
    { units: Math.ceil(total / 2), label: '' },
    { units: Math.floor(total / 2), label: '' },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sum = rows.reduce((n, r) => n + r.units, 0);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function save() {
    if (!db) return;
    setBusy(true);
    setError(null);
    try {
      await splitTask(db, receipt.id, task, rows);
      onClose();
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }

  return (
    <Sheet
      title="Split into different items"
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" disabled={busy} onClick={onBack}>
            Back
          </button>
          <button className="btn" disabled={busy || sum !== total || rows.filter((r) => r.units > 0).length < 2} onClick={() => void save()}>
            {busy ? 'Splitting…' : `Split into ${rows.filter((r) => r.units > 0).length}`}
          </button>
        </>
      }
    >
      <Printed task={task} />
      <p className="muted" style={{ margin: 0 }}>
        {total} pieces to split. Each part becomes its own task to name, photograph, classify and place. The receipt line stays as printed.
      </p>
      {rows.map((r, i) => (
        <div key={i} className="split-row">
          <QtyStepper value={r.units} min={0} max={total} onChange={(n) => set(i, { units: n })} />
          <input
            type="text"
            value={r.label}
            onChange={(e) => set(i, { label: e.target.value })}
            placeholder={i === 0 ? 'e.g. Red' : i === 1 ? 'e.g. Gold' : 'Note (optional)'}
            aria-label={`Part ${i + 1} note`}
          />
          {rows.length > 2 && (
            <button type="button" className="text-btn" aria-label={`Remove part ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              ×
            </button>
          )}
        </div>
      ))}
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
        <button className="link-button" onClick={() => setRows([...rows, { units: Math.max(0, total - sum), label: '' }])}>
          + Another item
        </button>
        {total <= 24 && (
          <button className="link-button" onClick={() => setRows(Array.from({ length: total }, () => ({ units: 1, label: '' })))}>
            One item per piece
          </button>
        )}
      </div>
      <p className={sum === total ? 'muted' : 'form-error'} style={{ margin: 0 }} role="status">
        {sum === total ? `All ${total} pieces assigned.` : sum < total ? `${total - sum} not assigned yet.` : `${sum - total} too many.`}
      </p>
      {error && <p className="form-error">{error}</p>}
    </Sheet>
  );
}

// ---------- add pieces from a task: a new item, or more of an existing one ----------

function PlaceSheet({
  receipt,
  task,
  start,
  onClose,
  onBack,
}: {
  receipt: ReceiptDoc;
  task: CatalogTask;
  start: 'new' | 'existing';
  onClose: () => void;
  onBack: () => void;
}) {
  const { db, products, productById, locationById } = useInventory();
  const actor = useActor();
  const { queue } = useUploads();
  const left = task.remaining;
  const line = task.lines[0]!;
  const matches = useLineMatches(receipt, task);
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
  const toast = useToast();

  // Each step opens at its top.
  useEffect(() => {
    document.querySelector('.sheet__body')?.scrollTo({ top: 0 });
  }, [step, path, product]);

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
          ? `Only ${left} left to place.`
          : null;

  const name = path === 'existing' ? (product?.name ?? '') : draft.name.trim();
  const usedBefore = task.productIds.map((id) => productById.get(id)).filter((p): p is Product => Boolean(p));
  const suggestions = [...usedBefore, ...matches.products.filter((p) => !usedBefore.some((u) => u.id === p.id))];
  const typedMatches = path === 'new' ? nameMatches(draft.name, products).filter((p) => !suggestions.some((s) => s.id === p.id)) : [];
  const sku = skuOf(task);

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
      await placeFromTask(db, actor, receipt, task, productId, rows);
      const used = [...new Set(filled.map((r) => r.locationId))];
      await Promise.all(used.map((id) => noteToteChange(db, id, { added: true })));
      // No confirmation screen (Dec 15): straight back to the checklist, with a toast.
      const where = used.map((id) => locationById.get(id)).filter((l): l is NonNullable<typeof l> => Boolean(l));
      const totes = where.filter((l) => l.kind === 'tote');
      toast({
        text: `✓ ${total} piece${total === 1 ? '' : 's'} of ${name} placed in ${where.map((l) => locationName(l)).join(' and ')}.`,
        // The tote photo stays optional and out of the way: one tap to its page if she wants it.
        link:
          where.length === 1 && where[0]!.kind === 'arrangement'
            ? { to: `/arrangements/${where[0]!.id}`, label: 'Open arrangement' }
            : totes.length === 1
              ? { to: `/totes/${totes[0]!.code}`, label: 'Tote photo' }
              : undefined,
      });
      onClose();
      return;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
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
          <Printed task={task} />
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
                <Printed task={task} onUse={() => setDraft({ ...draft, name: titleCase(task.description) })} />
                {matches.generic && sku && (
                  <p className="muted suggest__quiet">
                    #{sku} is a department number at {receipt.retailer}, used for many different items.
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
                  {task.recorded > 0 ? 'a different item' : 'change'}
                </button>
              </div>
            )
          )}
          <p className="muted" style={{ margin: 0 }}>
            {/* While saving, the live count drops to 0 before the sheet closes; don't flash it. */}
            {busy ? `Placing ${total}…` : `${left} to place.${left > 1 ? ' Split between totes, places and arrangements as you put them away.' : ''}`}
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
                      {/* In an arrangement "available" just means in good shape (Dec 16). */}
                      {st === 'available' && isArrangementId(r.locationId) ? 'Good condition' : STATUS_LABELS[st]}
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
          {tried && !busy && problem && (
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

// ---------- link a task to pieces counted before the receipt ----------

function MatchSheet({
  receipt,
  task,
  onClose,
  onBack,
  onPlaceRest,
}: {
  receipt: ReceiptDoc;
  task: CatalogTask;
  onClose: () => void;
  onBack: () => void;
  onPlaceRest: () => void;
}) {
  const { db } = useInventory();
  const actor = useActor();
  const left = task.remaining;
  const matches = useLineMatches(receipt, task);
  const [product, setProduct] = useState<Product | null>(null);
  const [units, setUnits] = useState(left);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ matched: number; excess: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  useEffect(() => {
    document.querySelector('.sheet__body')?.scrollTo({ top: 0 });
  }, [product, result]);

  async function match() {
    if (!db || !actor || !product) return;
    setBusy(true);
    setError(null);
    try {
      const r = await matchTaskToStock(db, actor, receipt, task, product.id, units);
      if (r.matched > 0 && r.excess === 0) {
        // Nothing left to decide: back to the checklist with a toast, as when placing.
        toast({ text: `✓ ${r.matched} piece${r.matched === 1 ? '' : 's'} of ${product.name} now carry this receipt.` });
        onClose();
        return;
      }
      setResult(r);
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
            Every piece of {product?.name} is already linked to a receipt, so there was nothing to link this one to.
          </p>
        )}
        {result.excess > 0 && (
          <p style={{ margin: 0 }}>
            This receipt line has {result.excess} more than {result.matched > 0 ? 'that' : 'were linked'}. If you have them, record them as new pieces now. If not, the line stays open on the receipt’s checklist for later.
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
      <Printed task={task} />
      <p className="muted" style={{ margin: 0 }}>
        For pieces you counted in a tote or staging area before this receipt turned up. They gain this receipt’s store, date and price; no
        pieces are added.
      </p>
      {!product ? (
        <ProductPicker
          onPick={setProduct}
          label="Which item are they?"
          suggested={matches.products}
          suggestedLabel={`Recorded before at ${receipt.retailer} as #${task.lines[0]!.itemNumber}`}
        />
      ) : (
        <>
          <div className="chosen-item">
            <StoredImage path={product.photo?.thumb} alt="" />
            <span>
              <strong>{product.name}</strong>
              <span className="muted"> · {product.ownedQty} owned</span>
            </span>
          </div>
          <Field label="Pieces from this task">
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

// ---------- undo what a task placed or matched ----------

function UndoSheet({
  receipt,
  task,
  productName,
  onClose,
  onBack,
}: {
  receipt: ReceiptDoc;
  task: CatalogTask;
  productName?: string;
  onClose: () => void;
  onBack: () => void;
}) {
  const { db, locationById } = useInventory();
  const actor = useActor();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = task.recorded;

  async function undo() {
    if (!db || !actor) return;
    setBusy(true);
    setError(null);
    try {
      await undoTask(db, actor, receipt.id, task);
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
            {busy ? 'Undoing…' : `Undo ${plural(n, 'piece')}`}
          </button>
        </>
      }
    >
      <p style={{ margin: 0 }}>
        Takes the {plural(n, 'piece')} recorded from <strong>{taskTitle(task)}</strong>
        {productName && productName !== task.description ? ` (${productName})` : ''} back out of inventory, so{' '}
        {task.lines.length > 1 ? 'the lines' : 'the line'} can be fixed and placed again or deleted.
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
