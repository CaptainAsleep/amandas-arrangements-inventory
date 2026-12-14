import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getDownloadURL, ref } from 'firebase/storage';
import { useInventory } from '../../data/InventoryProvider';
import { syncReceiptSummary, updateReceipt, type ReceiptDoc } from '../../data/receiptOps';
import { formatMoney, lineState, lineTotal, parseMoney, remainingUnits, summarize, type ReceiptLine } from '../../domain/receipts';
import { getFirebase } from '../../lib/firebase';
import { useAuth } from '../../lib/auth';
import { CaptureButton } from '../../media/CaptureButton';
import { StoredImage } from '../../media/StoredImage';
import { useUploads } from '../../media/UploadsProvider';
import type { StoredPhoto } from '../../media/queue';
import { Sheet } from '../../ui/Sheet';
import { Empty, Field } from '../../ui/controls';
import { LineEditSheet, LineSheet } from './LineSheets';
import { useReceipt } from './useReceipt';

export function ReceiptPage() {
  const { id } = useParams();
  const { db } = useInventory();
  const { receipt, lines } = useReceipt(db, id);
  if (receipt === undefined) return <p className="muted">Loading…</p>;
  if (receipt === null) return <p>Receipt not found. <Link to="/receipts">Back</Link></p>;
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
  const s = summarize(r, lines);

  useEffect(() => {
    if (db && canEdit) void syncReceiptSummary(db, r, lines);
  }, [db, canEdit, r, lines]);

  useEffect(() => {
    if (queue) void queue.localPreviewFor({ kind: 'receipt', docId: r.id }).then(setPending);
  }, [queue, uploads, r.id]);

  const shown = onlyOpen ? lines.filter((l) => lineState(l) !== 'resolved') : lines;
  const selected = lines.find((l) => l.id === openLine) ?? null;

  return (
    <section>
      <p className="eyebrow" style={{ margin: 0 }}>
        <Link to="/receipts">Receipts</Link>
      </p>
      <div className="page-head">
        <div>
          <h1>{r.retailer || 'Unnamed store'}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {r.date ?? 'No date'}
            {r.storeLocation ? ` · ${r.storeLocation}` : ''}
          </p>
        </div>
        {canEdit && (
          <button className="btn btn--quiet btn--small" onClick={() => setEditing(true)}>
            Edit totals
          </button>
        )}
      </div>

      <div className="receipt-files">
        {pending && <img className="receipt-file" src={pending} alt="Receipt uploading" />}
        {(r.files ?? []).map((f) => (
          <ReceiptFile key={f.id} f={f} />
        ))}
        {!r.files?.length && !pending && <p className="muted">No photo yet. The original is kept full size so it stays readable.</p>}
      </div>
      {canEdit && queue && (
        <CaptureButton
          label={r.files?.length ? 'Add another page' : 'Photograph receipt'}
          allowPdf
          multiple
          onCaptured={(img) =>
            queue.enqueue({ kind: 'receipt', docId: r.id, receipt: { date: r.date ?? '', retailer: r.retailer } }, img, 'append').then(() => undefined)
          }
        />
      )}

      <div className="check-card">
        <dl className="facts">
          <dt>Inventory lines</dt>
          <dd>{formatMoney(s.inventoryCents)}</dd>
          <dt>Supplies</dt>
          <dd>{formatMoney(s.suppliesCents)}</dd>
          <dt>Personal (excluded)</dt>
          <dd>{formatMoney(s.personalCents)}</dd>
          {r.discountCents ? (
            <>
              <dt>Receipt discount</dt>
              <dd>−{formatMoney(r.discountCents)}</dd>
            </>
          ) : null}
          <dt>Tax</dt>
          <dd>{formatMoney(r.taxCents)}</dd>
          <dt>Printed total</dt>
          <dd>{formatMoney(r.totalCents)}</dd>
        </dl>
        {s.unknownAmountLines > 0 && <p className="muted">{s.unknownAmountLines} line{s.unknownAmountLines === 1 ? ' has' : 's have'} no amount yet.</p>}
        {s.differenceCents !== null && s.differenceCents !== 0 && (
          <p className="form-error">Lines differ from the printed total by {formatMoney(s.differenceCents)}. A line may be missing or mistyped.</p>
        )}
        {s.differenceCents === 0 && <p className="muted">Lines match the printed total.</p>}
        {s.unallocated && <p className="muted">Receipt-level tax and discounts are kept as printed and not yet spread across items.</p>}
      </div>

      <div className="section">
        <h2>
          Checklist
          {canEdit && (
            <button className="btn btn--small" onClick={() => setAdding(true)}>
              Add line
            </button>
          )}
        </h2>
        <p className="muted" style={{ marginTop: 0 }}>
          {s.lines ? (s.openLines ? `${s.openLines} of ${s.lines} lines to finish · ${s.remainingUnits} pieces to place` : 'Every line is finished.') : 'Add each line from the receipt.'}
          {s.lines > 0 && (
            <label className="check" style={{ display: 'inline-flex', marginLeft: '0.75rem', minHeight: 0 }}>
              <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Only open lines
            </label>
          )}
        </p>
        {shown.length ? (
          <ul className="rows">
            {shown.map((l) => {
              const st = lineState(l);
              const product = l.productId ? productById.get(l.productId) : undefined;
              return (
                <li key={l.id} className={`row row--noimg line line--${l.class} line--${st}`}>
                  <button type="button" className="line__main" onClick={() => setOpenLine(l.id)} disabled={!canEdit && !product}>
                    <span className="row__title">{l.description || 'Line'}</span>
                    <span className="card__meta">
                      {l.itemNumber ? `#${l.itemNumber} · ` : ''}
                      {l.purchaseQty} × {formatMoney(l.actualPriceCents)} = {formatMoney(lineTotal(l))}
                      {l.class === 'inventory' && l.expectedUnits !== l.purchaseQty ? ` · ${l.expectedUnits} pieces` : ''}
                      {product ? ` · ${product.name}` : ''}
                    </span>
                  </button>
                  <span className="line__state">
                    {l.class === 'supplies'
                      ? 'Supplies'
                      : l.class === 'personal'
                        ? 'Personal'
                        : st === 'resolved'
                          ? 'Placed'
                          : st === 'partial'
                            ? `${remainingUnits(l)} left`
                            : 'To do'}
                  </span>
                  <span />
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty>{onlyOpen ? 'Nothing left to do.' : 'No lines yet.'}</Empty>
        )}
      </div>

      {editing && <ReceiptEditSheet r={r} onClose={() => setEditing(false)} />}
      {adding && <LineEditSheet receiptId={r.id} seq={(lines.at(-1)?.seq ?? 0) + 1} onClose={() => setAdding(false)} />}
      {selected && <LineSheet receipt={r} line={selected} onClose={() => setOpenLine(null)} />}
    </section>
  );
}

function ReceiptFile({ f }: { f: StoredPhoto }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const fb = getFirebase();
    if (fb) void getDownloadURL(ref(fb.storage, f.original)).then(setUrl, () => undefined);
  }, [f.original]);
  const isPdf = f.contentType === 'application/pdf';
  return (
    <a className="receipt-file" href={url ?? undefined} target="_blank" rel="noreferrer" title="Open the original">
      {isPdf ? <span className="img-placeholder">PDF · open</span> : <StoredImage path={f.thumb ?? f.preview} alt="Receipt page" />}
    </a>
  );
}

function ReceiptEditSheet({ r, onClose }: { r: ReceiptDoc; onClose: () => void }) {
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
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function save() {
    if (!db) return;
    const amounts = { subtotalCents: parseMoney(f.subtotal), discountCents: parseMoney(f.discount), taxCents: parseMoney(f.tax), totalCents: parseMoney(f.total) };
    if (Object.values(amounts).some((v) => Number.isNaN(v))) return setError('Check the amounts: numbers only, like 12.99.');
    await updateReceipt(db, r.id, { retailer: f.retailer.trim(), storeLocation: f.storeLocation.trim(), date: f.date || null, notes: f.notes, ...amounts });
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
            Cancel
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
    </Sheet>
  );
}
