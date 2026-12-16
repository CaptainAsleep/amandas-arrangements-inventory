import { Fragment, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useInventory } from '../../data/InventoryProvider';
import {
  deleteBlockers,
  deleteReceipt,
  deleteReceiptFile,
  syncReceiptSummary,
  undoLine,
  updateReceipt,
  type ReceiptDoc,
} from '../../data/receiptOps';
import { UndoBlocked } from '../../domain/stock';
import { locationName } from '../../data/model';
import { STATUS_LABELS } from '../../domain/types';
import {
  formatMoney,
  lineState,
  lineTotal,
  mismatchHint,
  parseMoney,
  remainingUnits,
  summarize,
  type ReceiptLine,
} from '../../domain/receipts';
import { getFirebase } from '../../lib/firebase';
import { useActor, useAuth } from '../../lib/auth';
import { AddPhotoTile } from '../../media/AddPhotoTile';
import { PageHeader } from '../../ui/PageHeader';
import { formatDate, plural } from '../../lib/format';
import { StoredImage } from '../../media/StoredImage';
import { ReceiptViewer } from '../../media/ReceiptViewer';
import { useUploads } from '../../media/UploadsProvider';
import type { StoredPhoto } from '../../media/queue';
import { Sheet } from '../../ui/Sheet';
import { Empty, Field } from '../../ui/controls';
import { LineEditSheet, LineSheet } from './LineSheets';
import { ReadPageSheet } from './ReadPageSheet';
import { readerStatus } from '../../media/readReceipt';
import type { ProcessedImage } from '../../media/process';
import { useReceipt } from './useReceipt';

export function ReceiptPage() {
  const { id } = useParams();
  const { db } = useInventory();
  const { receipt, lines } = useReceipt(db, id);
  if (receipt === undefined) return <p className="muted">Loading…</p>;
  if (receipt === null)
    return (
      <p>
        Receipt not found. <Link to="/receipts">Back</Link>
      </p>
    );
  return <ReceiptView r={receipt} lines={lines} />;
}

function ReceiptView({ r, lines }: { r: ReceiptDoc; lines: ReceiptLine[] }) {
  const { db, productById } = useInventory();
  const { canEdit } = useAuth();
  const { queue, summary: uploads } = useUploads();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  /** Pages added in this visit, offered for reading (the rest of a long receipt). */
  const [added, setAdded] = useState<ProcessedImage[]>([]);
  const [readingPages, setReadingPages] = useState(false);
  const canRead = readerStatus() !== 'off';
  const s = summarize(r, lines);
  const hint = mismatchHint(lines, s.differenceCents);

  useEffect(() => {
    if (db && canEdit) void syncReceiptSummary(db, r, lines);
  }, [db, canEdit, r, lines]);

  useEffect(() => {
    if (queue) void queue.localPreviewFor({ kind: 'receipt', docId: r.id }).then(setPending);
  }, [queue, uploads, r.id]);

  const shown = onlyOpen ? lines.filter((l) => lineState(l) !== 'resolved') : lines;
  const selected = lines.find((l) => l.id === openLine) ?? null;

  const totalRows: [string, string][] = (
    [
      ['Inventory', s.inventoryCents ? formatMoney(s.inventoryCents) : ''],
      ['Supplies', s.suppliesCents ? formatMoney(s.suppliesCents) : ''],
      ['Personal (excluded)', s.personalCents ? formatMoney(s.personalCents) : ''],
      ['Receipt discount', r.discountCents ? `−${formatMoney(r.discountCents)}` : ''],
      ['Tax', r.taxCents !== null ? formatMoney(r.taxCents) : ''],
      ['Printed total', r.totalCents !== null ? formatMoney(r.totalCents) : ''],
    ] as [string, string][]
  ).filter(([, v]) => v);

  return (
    <section>
      <PageHeader
        back={{ to: '/receipts', label: 'Receipts' }}
        title={r.retailer || 'Unnamed store'}
        subtitle={[r.date ? formatDate(r.date) : 'No date', r.storeLocation].filter(Boolean).join(' · ')}
        actions={
          canEdit && (
            <button className="btn btn--quiet btn--small" onClick={() => setEditing(true)}>
              Edit
            </button>
          )
        }
      />

      <div className="file-strip" aria-label="Receipt pages">
        {pending && <img className="receipt-file" src={pending} alt="Receipt uploading" />}
        {(r.files ?? []).map((f) => (
          <ReceiptFile key={f.id} f={f} onOpen={() => setViewing(f.id)} />
        ))}
        {canEdit && queue && (
          <AddPhotoTile
            label={r.files?.length || pending ? 'Add page' : 'Photograph receipt'}
            allowPdf
            className={r.files?.length || pending ? '' : 'file-add--wide'}
            onCaptured={async (img) => {
              await queue.enqueue({ kind: 'receipt', docId: r.id, receipt: { date: r.date ?? '', retailer: r.retailer } }, img, 'append');
              setAdded((a) => [...a, img]);
            }}
          />
        )}
        {!r.files?.length && !pending && !canEdit && <p className="muted">No photo of this receipt.</p>}
      </div>
      {canEdit && canRead && added.length > 0 && (
        <div className="notice page-read-offer">
          <span>{added.length === 1 ? 'Page added.' : `${added.length} pages added.`} Read its lines into the checklist?</span>
          <span className="page-read-offer__actions">
            <button className="btn btn--small btn--quiet" onClick={() => setAdded([])}>
              Not now
            </button>
            <button className="btn btn--small" onClick={() => setReadingPages(true)}>
              Read {added.length === 1 ? 'page' : 'pages'}
            </button>
          </span>
        </div>
      )}

      <div className="section" style={{ marginTop: '1rem' }}>
        <h2>
          Checklist
          {canEdit && (
            <button className="btn btn--small" onClick={() => setAdding(true)}>
              Add line
            </button>
          )}
        </h2>
        <div className="checklist-meta">
          <span className="muted">
            {s.lines
              ? s.openLines
                ? `${s.openLines} of ${s.lines} lines to finish · ${plural(s.remainingUnits, 'piece')} to place`
                : 'Every line is finished.'
              : 'Add each line from the receipt.'}
          </span>
          {s.lines > 0 && s.openLines > 0 && s.openLines < s.lines && (
            <label className="check check--small">
              <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Open only
            </label>
          )}
        </div>
        {shown.length ? (
          <ul className="rows">
            {shown.map((l) => {
              const st = lineState(l);
              const product = l.productId ? productById.get(l.productId) : undefined;
              const others = new Set([...(l.productIds ?? []), ...(l.productId ? [l.productId] : [])]).size - 1;
              return (
                <li key={l.id} className={`row row--noimg line line--${l.class} line--${st}`}>
                  <button type="button" className="line__main" onClick={() => setOpenLine(l.id)} disabled={!canEdit && !product}>
                    {/* Once an item is chosen its own name leads; the printed text stays for reference (Dec 15 §2). */}
                    <span className="row__title">
                      {product ? product.name : l.description || 'Line'}
                      {product && others > 0 ? <span className="muted"> + {others} more</span> : null}
                    </span>
                    <span className="card__meta">
                      {product ? <span className="line__printed">{l.description}</span> : null}
                      {product ? ' · ' : ''}
                      {l.itemNumber ? `#${l.itemNumber} · ` : ''}
                      {l.purchaseQty} × {formatMoney(l.actualPriceCents)}
                      {l.regularPriceCents ? ` (reg. ${formatMoney(l.regularPriceCents)})` : ''} = {formatMoney(lineTotal(l))}
                      {l.class === 'inventory' && l.expectedUnits !== l.purchaseQty ? ` · ${l.expectedUnits} pieces` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="line__state"
                    onClick={() => setOpenLine(l.id)}
                    disabled={!canEdit && !product}
                    aria-label={`${l.description || 'Line'}: ${stateLabel(l, st)}. Open`}
                  >
                    {stateLabel(l, st)}
                    {canEdit && l.class === 'inventory' && st !== 'resolved' && <span aria-hidden="true"> ›</span>}
                  </button>
                  <span />
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty>
            {onlyOpen ? 'Nothing left to do.' : 'No lines yet.'}
            {!onlyOpen && canEdit && (
              <div>
                <button className="btn" onClick={() => setAdding(true)}>
                  Add the first line
                </button>
              </div>
            )}
          </Empty>
        )}
      </div>

      {(totalRows.length > 0 || s.lines > 0) && (
        <div className="section">
          <h2>Totals</h2>
          {totalRows.length > 0 && (
            <dl className="facts">
              {totalRows.map(([k, v]) => (
                <Fragment key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </Fragment>
              ))}
            </dl>
          )}
          {s.unknownAmountLines > 0 && (
            <p className="muted">
              {s.unknownAmountLines} line{s.unknownAmountLines === 1 ? ' has' : 's have'} no amount yet.
            </p>
          )}
          {s.differenceCents !== null && s.differenceCents !== 0 && (
            <div className="notice notice--warn">
              <p style={{ margin: 0 }}>
                {hint?.kind === 'doubled' ? (
                  <>
                    Lines come to {formatMoney(-s.differenceCents)} more than the printed total.{' '}
                    <strong>{hint.lines[0].description || 'A line'}</strong> appears twice at exactly that amount, probably from overlapping
                    photos. If it was only bought once, delete one of them.
                  </>
                ) : hint?.kind === 'extra' ? (
                  <>Lines come to {formatMoney(hint.cents)} more than the printed total. A line may be doubled or mistyped.</>
                ) : (
                  <>
                    Lines come to {formatMoney(s.differenceCents)} less than the printed total. A line may be missing
                    {(r.files?.length ?? 0) > 0 ? ': check the end of the receipt, or add a photo of any part that wasn’t captured' : ''}.
                  </>
                )}
              </p>
              {hint?.kind === 'doubled' && canEdit && (
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
                  {hint.lines.map((l, i) => (
                    <button key={l.id} className="btn btn--small btn--quiet" onClick={() => setOpenLine(l.id)}>
                      Open {i === 0 ? 'first' : 'second'}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {s.differenceCents === 0 && <p className="muted">✓ Lines match the printed total.</p>}
          {s.unallocated && <p className="muted">Tax and receipt discounts are kept as printed, not yet spread across items.</p>}
          {r.totalCents === null && canEdit && (
            <button className="link-button" onClick={() => setEditing(true)}>
              Add the printed total to check the lines
            </button>
          )}
        </div>
      )}

      {canEdit && (
        <div className="section danger-zone">
          <button className="btn btn--quiet btn--small btn--danger-text" onClick={() => setDeleting(true)}>
            Delete receipt
          </button>
        </div>
      )}

      {readingPages && (
        <ReadPageSheet
          r={r}
          lines={lines}
          pages={added}
          onClose={() => setReadingPages(false)}
          onDone={() => {
            setReadingPages(false);
            setAdded([]);
          }}
        />
      )}
      {viewing && (
        <ReceiptViewer
          files={r.files ?? []}
          startId={viewing}
          onClose={() => setViewing(null)}
          onDelete={canEdit && db ? (f) => deleteReceiptFile(db, getFirebase()?.storage ?? null, r, f.id) : undefined}
        />
      )}
      {deleting && (
        <DeleteReceiptSheet
          r={r}
          lines={lines}
          onClose={() => setDeleting(false)}
          onOpenLine={(id) => {
            setDeleting(false);
            setOpenLine(id);
          }}
        />
      )}
      {editing && (
        <ReceiptEditSheet
          r={r}
          onClose={() => setEditing(false)}
          onDelete={() => {
            setEditing(false);
            setDeleting(true);
          }}
        />
      )}
      {adding && <LineEditSheet receiptId={r.id} seq={(lines.at(-1)?.seq ?? 0) + 1} onClose={() => setAdding(false)} />}
      {selected && <LineSheet receipt={r} line={selected} onClose={() => setOpenLine(null)} />}
    </section>
  );
}

function ReceiptFile({ f, onOpen }: { f: StoredPhoto; onOpen: () => void }) {
  const isPdf = f.contentType === 'application/pdf';
  return (
    <button type="button" className="receipt-file" onClick={onOpen} aria-label={isPdf ? 'View receipt PDF' : 'View receipt photo'}>
      {isPdf ? <span className="img-placeholder">PDF</span> : <StoredImage path={f.thumb ?? f.preview} alt="" />}
    </button>
  );
}

function ReceiptEditSheet({ r, onClose, onDelete }: { r: ReceiptDoc; onClose: () => void; onDelete: () => void }) {
  const { db } = useInventory();
  const cents = (v: number | null) => (v === null ? '' : (v / 100).toFixed(2));
  const [f, setF] = useState({
    retailer: r.retailer,
    storeLocation: r.storeLocation,
    date: r.date ?? '',
    subtotal: cents(r.subtotalCents),
    discount: cents(r.discountCents),
    tax: cents(r.taxCents),
    total: cents(r.totalCents),
    notes: r.notes ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [initial] = useState(() => JSON.stringify(f));
  const dirty = JSON.stringify(f) !== initial;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function save() {
    if (!db) return;
    const amounts = {
      subtotalCents: parseMoney(f.subtotal),
      discountCents: parseMoney(f.discount),
      taxCents: parseMoney(f.tax),
      totalCents: parseMoney(f.total),
    };
    if (Object.values(amounts).some((v) => Number.isNaN(v))) return setError('Check the amounts: numbers only, like 12.99.');
    await updateReceipt(db, r.id, {
      retailer: f.retailer.trim(),
      storeLocation: f.storeLocation.trim(),
      date: f.date || null,
      notes: f.notes,
      ...amounts,
    });
    onClose();
  }
  return (
    <Sheet
      title="Receipt details"
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onClose}>
            {dirty ? 'Discard changes' : 'Cancel'}
          </button>
          <button className="btn" onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      <Field label="Store">
        <input type="text" value={f.retailer} onChange={set('retailer')} />
      </Field>
      <Field label="Location">
        <input type="text" value={f.storeLocation} onChange={set('storeLocation')} />
      </Field>
      <Field label="Date">
        <input type="date" value={f.date} onChange={set('date')} />
      </Field>
      <div className="two-col">
        <Field label="Subtotal ($)">
          <input type="text" inputMode="decimal" value={f.subtotal} onChange={set('subtotal')} />
        </Field>
        <Field label="Receipt discount ($)">
          <input type="text" inputMode="decimal" value={f.discount} onChange={set('discount')} />
        </Field>
        <Field label="Tax ($)">
          <input type="text" inputMode="decimal" value={f.tax} onChange={set('tax')} />
        </Field>
        <Field label="Total ($)">
          <input type="text" inputMode="decimal" value={f.total} onChange={set('total')} />
        </Field>
      </div>
      <Field label="Notes">
        <textarea value={f.notes} onChange={set('notes')} />
      </Field>
      {error && <p className="form-error">{error}</p>}
      <div className="danger-zone">
        <button className="btn btn--quiet btn--small btn--danger-text" onClick={onDelete}>
          Delete this receipt…
        </button>
      </div>
    </Sheet>
  );
}

function DeleteReceiptSheet({
  r,
  lines,
  onClose,
  onOpenLine,
}: {
  r: ReceiptDoc;
  lines: ReceiptLine[];
  onClose: () => void;
  onOpenLine: (id: string) => void;
}) {
  const { db, locationById } = useInventory();
  const actor = useActor();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blockers = deleteBlockers(lines);
  const photos = r.files?.length ?? 0;

  async function remove() {
    if (!db) return;
    setBusy(true);
    try {
      await deleteReceipt(db, getFirebase()?.storage ?? null, r, lines);
      navigate('/receipts', { replace: true });
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }

  async function undoAllAndDelete() {
    if (!db || !actor) return;
    setBusy(true);
    setError(null);
    let current: ReceiptLine | undefined;
    try {
      for (const l of blockers) {
        current = l;
        await undoLine(db, actor, r.id, l);
      }
      current = undefined;
      // Undone lines now carry 0 recorded pieces; delete re-checks the database before removing anything.
      await deleteReceipt(
        db,
        getFirebase()?.storage ?? null,
        r,
        lines.map((l) => ({ ...l, recordedUnits: 0 })),
      );
      navigate('/receipts', { replace: true });
    } catch (e) {
      setBusy(false);
      if (e instanceof UndoBlocked && e.locationId) {
        const loc = locationById.get(e.locationId);
        const where = loc ? locationName(loc) : 'where they were placed';
        const status = e.status && e.status !== 'available' ? ` as ${STATUS_LABELS[e.status].toLowerCase()}` : '';
        setError(
          `${current?.description || 'A line'}: ${e.need} were placed in ${where}${status}, but only ${e.have} are there now. Move them back, or open the line to undo what you can. Nothing else was deleted.`,
        );
      } else setError((e as Error).message);
    }
  }

  if (blockers.length) {
    const pieces = blockers.reduce((n, l) => n + l.recordedUnits, 0);
    return (
      <Sheet
        title="Delete this receipt?"
        open
        onClose={onClose}
        footer={
          <>
            <button className="btn btn--quiet" disabled={busy} onClick={onClose}>
              Keep it
            </button>
            <button className="btn btn--danger" disabled={busy || !actor} onClick={() => void undoAllAndDelete()}>
              {busy ? 'Working…' : 'Undo pieces and delete'}
            </button>
          </>
        }
      >
        <p style={{ margin: 0 }}>
          {plural(pieces, 'piece')} from this receipt {pieces === 1 ? 'is' : 'are'} in inventory. Deleting takes{' '}
          {pieces === 1 ? 'it' : 'them'} back out first, the same as <strong>Undo placed pieces</strong> on each line, then deletes the
          receipt, its {plural(lines.length, 'line')}
          {photos ? ` and ${plural(photos, 'photo')}` : ''}. This can’t be undone.
        </p>
        <ul className="plain-list">
          {blockers.map((l) => (
            <li key={l.id}>
              <button className="link-button" disabled={busy} onClick={() => onOpenLine(l.id)}>
                {l.description || 'Line'}
              </button>{' '}
              <span className="muted">· {plural(l.recordedUnits, 'piece')}</span>
            </li>
          ))}
        </ul>
        <p className="muted" style={{ margin: 0 }}>
          The items stay in your catalog. If any pieces have moved since they were placed, nothing is deleted and you’ll be told where.
        </p>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
      </Sheet>
    );
  }

  return (
    <Sheet
      title="Delete this receipt?"
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onClose}>
            Keep it
          </button>
          <button className="btn btn--danger" disabled={busy} onClick={() => void remove()}>
            {busy ? 'Deleting…' : 'Delete receipt'}
          </button>
        </>
      }
    >
      <p style={{ margin: 0 }}>
        {r.retailer || 'This receipt'}
        {r.date ? `, ${formatDate(r.date)}` : ''}
        {', '}
        {[lines.length ? plural(lines.length, 'line') : null, photos ? plural(photos, 'photo') : null].filter(Boolean).join(' and ') ||
          'with nothing on it yet'}
        {'. '}This can’t be undone.
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </Sheet>
  );
}

function stateLabel(l: ReceiptLine, st: ReturnType<typeof lineState>): string {
  if (l.class === 'supplies') return 'Supplies';
  if (l.class === 'personal') return 'Personal';
  if (st === 'resolved') return 'Placed';
  return st === 'partial' ? `${remainingUnits(l)} left` : 'To do';
}
