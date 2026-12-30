import { Fragment, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useInventory } from '../data/InventoryProvider';
import { locationLink, missingForComplete, purchaseLines, termName, wherePieces, type Product } from '../data/model';
import { updateProduct } from '../data/ops';
import { STATUS_LABELS, type Acquisition, type AcquisitionSource, type Cost, type Retirement, type Status } from '../domain/types';
import type { VocabListKey } from '../domain/vocab';
import { useActor, useAuth } from '../lib/auth';
import { redateLots, revalueLot } from '../domain/stock';
import { PhotoBlock } from '../media/PhotoBlock';
import { PageHeader } from '../ui/PageHeader';
import { formatDate } from '../lib/format';
import { useUploads } from '../media/UploadsProvider';
import { Sheet } from '../ui/Sheet';
import { Empty, Field } from '../ui/controls';
import { ChangeSheet } from './ChangeSheet';
import { AddItemSheet } from './AddItemSheet';
import { describeValue, ProductFields, type ProductDraft } from './ProductFields';
import { categoryName, fieldsFor } from '../domain/classification';

const SOURCE_LABEL: Record<string, string> = {
  receipt: 'Receipt',
  unknown: 'Not sourced yet',
  gift: 'Gift',
  yardSale: 'Yard sale or thrift',
  oldStock: 'Old stock',
  handmade: 'Handmade',
};

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function ProductPage() {
  const { id } = useParams();
  const { ready, productById } = useInventory();
  const p = id ? productById.get(id) : undefined;
  if (!ready) return <p className="muted">Loading…</p>;
  if (!p)
    return (
      <p>
        Item not found. <Link to="/find">Back</Link>
      </p>
    );
  return <ProductView p={p} />;
}

function ProductView({ p }: { p: Product }) {
  const { db, vocab, holdings, locationById, placeById } = useInventory();
  const { canEdit } = useAuth();
  const { queue, summary } = useUploads();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState<{ locationId: string; status: Status; qty: number } | null>(null);
  const [lots, setLots] = useState<Acquisition[]>([]);
  const [redating, setRedating] = useState<{ lot: Acquisition; ids: string[] } | null>(null);
  const [retired, setRetired] = useState<Retirement[]>([]);
  const [localPhoto, setLocalPhoto] = useState<string | null>(null);

  useEffect(() => {
    if (!db) return;
    const a = onSnapshot(query(collection(db, 'acquisitions'), where('productId', '==', p.id)), (s) =>
      setLots(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Acquisition, 'id'>) }))),
    );
    const r = onSnapshot(query(collection(db, 'retirements'), where('productId', '==', p.id)), (s) =>
      setRetired(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Retirement, 'id'>) }))),
    );
    return () => {
      a();
      r();
    };
  }, [db, p.id]);

  useEffect(() => {
    if (!queue) return;
    void queue.localPreviewFor({ kind: 'product', docId: p.id }).then(setLocalPhoto);
  }, [queue, summary, p.id]);

  const here = holdings.filter((h) => h.productId === p.id).sort((a, b) => a.locationId.localeCompare(b.locationId));
  const missing = missingForComplete(p);
  const names = (key: VocabListKey, ids: string[]) => ids.map((i) => termName(vocab, key, i)).join(', ');
  // Category fields in the brief's order; a measurement not taken shows as unknown, never 0 (§2).
  const categoryDetails: [string, string][] = fieldsFor(p.categoryId, p.attrs).map((f) => {
    const shown = describeValue(vocab, f, p.attrs[f.key]);
    return [f.label, shown || (f.kind === 'number' ? 'Unknown' : f.kind === 'fullness' ? 'Unrated' : '')];
  });
  const details: [string, string][] = (
    [
      ['Category', categoryName(p.categoryId)],
      ...categoryDetails,
      ['Colors', names('colors', p.colors)],
      ['Seasons', names('seasons', p.seasons)],
      ['Holidays', names('holidays', p.holidays)],
      ['Packs with', p.packingGroupId ? termName(vocab, 'packingGroups', p.packingGroupId) : ''],
    ] as [string, string][]
  ).filter(([, v]) => v);

  return (
    <section>
      <PageHeader
        back={{ to: '/find', label: 'Find' }}
        title={p.name}
        subtitle={p.kind === 'arrangement' ? 'Arrangement' : undefined}
        actions={
          canEdit && (
            <>
              {p.status !== 'retired' && !(p.tracking === 'unique' && p.ownedQty > 0) && (
                <button className="btn btn--quiet btn--small" onClick={() => setAdding(true)}>
                  Add pieces
                </button>
              )}
              <button className="btn btn--quiet btn--small" onClick={() => setEditing(true)}>
                Edit
              </button>
            </>
          )
        }
      />
      <div className="detail">
        <div className="detail__side">
          <PhotoBlock
            path={p.photo?.preview}
            original={p.photo?.original}
            localUrl={localPhoto}
            alt={p.name}
            canEdit={canEdit && !!queue}
            onCaptured={(img) => queue!.enqueue({ kind: 'product', docId: p.id }, img, 'replace').then(() => undefined)}
          />
        </div>
        <div>
          <div className="stat-row">
            <div className="stat">
              <strong>{p.ownedQty}</strong>
              <span>Owned</span>
            </div>
            <div className="stat">
              <strong>{p.availableQty}</strong>
              <span>Available</span>
            </div>
            {p.kind === 'arrangement' && (
              <div className="stat">
                <strong>{p.value?.cents != null ? money(p.value.cents) : '—'}</strong>
                <span>{p.value?.cents != null ? (p.value.basis === 'estimate' ? 'Estimated value' : 'Value') : 'Value unknown'}</span>
              </div>
            )}
          </div>
          {missing.length > 0 && (
            <p className="notice">
              Draft: still needs {missing.join(', ')}.{' '}
              {canEdit && (
                <button className="link-button" onClick={() => setEditing(true)}>
                  Add details
                </button>
              )}
            </p>
          )}
          {details.length > 0 && (
            <dl className="details">
              {details.map(([k, v]) => (
                <Fragment key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </Fragment>
              ))}
            </dl>
          )}
          {p.description && <p>{p.description}</p>}

          <div className="section">
            <h2>Where they are</h2>
            {here.length ? (
              <ul className="rows">
                {here.map((h) => {
                  const loc = locationById.get(h.locationId);
                  const link = loc ? locationLink(loc) : `/staging/${h.locationId}`;
                  const w = wherePieces(h.locationId, locationById, placeById);
                  return (
                    <li key={h.id} className="row row--noimg">
                      <div className="row__main">
                        <Link className="row__title" to={link}>
                          {w.name}
                        </Link>
                        <div className="card__meta">
                          {w.detail}
                          {h.status !== 'available' && (
                            <span className="tag tag--status" style={{ marginLeft: '0.5rem' }}>
                              {STATUS_LABELS[h.status]}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="row__qty">{h.qty}</span>
                      {canEdit ? (
                        <button
                          className="btn btn--quiet btn--small"
                          onClick={() => setChanging({ locationId: h.locationId, status: h.status, qty: h.qty })}
                        >
                          Change
                        </button>
                      ) : (
                        <span />
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <Empty>None on hand.</Empty>
            )}
          </div>

          <div className="section">
            <h2>Purchase history</h2>
            {lots.length ? (
              <ul className="rows">
                {purchaseLines(lots).map(({ lot: l, ids }) => (
                    <li key={l.id} className="row row--noimg">
                      <div className="row__main">
                        {l.receiptId ? (
                          <Link className="row__title" to={`/receipts/${l.receiptId}`}>
                            {l.retailer ?? 'Receipt'}
                          </Link>
                        ) : (
                          <span className="row__title">
                            {l.source === 'receipt' && l.retailer ? l.retailer : (SOURCE_LABEL[l.source] ?? l.source)}
                          </span>
                        )}
                        <div className="card__meta">
                          {l.acquiredOn ? formatDate(l.acquiredOn) : 'Date unknown'} ·{' '}
                          {l.cost.state === 'documented'
                            ? `${money(l.cost.unitCents ?? 0)} each`
                            : l.cost.state === 'zero'
                              ? 'No cost'
                              : 'Cost unknown'}
                        </div>
                      </div>
                      <span className="row__qty">{l.units}</span>
                      {canEdit && l.units > 0 ? (
                        <button className="btn btn--quiet btn--small" onClick={() => setRedating({ lot: l, ids })}>
                          {l.receiptId ? 'Date' : 'Edit'}
                        </button>
                      ) : (
                        <span />
                      )}
                    </li>
                  ))}
              </ul>
            ) : (
              <Empty>No purchases recorded.</Empty>
            )}
          </div>

          {retired.length > 0 && (
            <div className="section">
              <h2>Retired</h2>
              <ul className="rows">
                {[...retired]
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((r) => (
                    <li key={r.id} className="row row--noimg">
                      <div className="row__main">
                        <span className="row__title">{r.reason}</span>
                        <div className="card__meta">
                          {formatDate(r.date)} · cost {money(r.costRetiredCents)}
                          {r.unknownCostUnits ? ` + ${r.unknownCostUnits} of unknown cost` : ''} ·{' '}
                          {r.method === 'manual' ? 'chosen purchases' : 'oldest first'}
                        </div>
                      </div>
                      <span className="row__qty">{r.qty}</span>
                      <span />
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {adding && <AddItemSheet product={p} onClose={() => setAdding(false)} />}
      {editing && <EditProductSheet p={p} onClose={() => setEditing(false)} />}
      {redating && <RedateSheet lot={redating.lot} ids={redating.ids} onClose={() => setRedating(null)} />}
      {changing && (
        <ChangeSheet
          productId={p.id}
          locationId={changing.locationId}
          status={changing.status}
          max={changing.qty}
          onClose={() => setChanging(null)}
        />
      )}
    </section>
  );
}

function EditProductSheet({ p, onClose }: { p: Product; onClose: () => void }) {
  const { db } = useInventory();
  const [draft, setDraft] = useState<ProductDraft>({
    name: p.name,
    description: p.description,
    categoryId: p.categoryId,
    attrs: { ...(p.attrs ?? {}) },
    colors: p.colors,
    seasons: p.seasons,
    holidays: p.holidays,
    packingGroupId: p.packingGroupId,
  });
  const [estimate, setEstimate] = useState(p.value?.cents != null ? (p.value.cents / 100).toFixed(2) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!db) return;
    if (!draft.name.trim()) return setError('Give it a name.');
    setBusy(true);
    const patch: Parameters<typeof updateProduct>[2] = { ...draft, name: draft.name.trim() };
    // A Finished Arrangement is one distinct piece (v1.1 §4.9); counted items stay counted.
    if (draft.categoryId === 'finished-arrangements') patch.kind = 'arrangement';
    else if (p.kind === 'arrangement') patch.kind = 'item';
    if (p.kind === 'arrangement' && p.value?.basis !== 'receipt') {
      const cents = Math.round(Number.parseFloat(estimate) * 100);
      patch.value = estimate.trim() && Number.isFinite(cents) ? { cents, basis: 'estimate' } : { cents: null, basis: 'unknown' };
    }
    patch.status = missingForComplete({ ...p, ...patch } as Product).length ? 'draft' : 'active';
    await updateProduct(db, p.id, patch);
    setBusy(false);
    onClose();
  }

  return (
    <Sheet
      title="Edit item"
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={busy} onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      <ProductFields draft={draft} onChange={setDraft} />
      {p.kind === 'arrangement' && p.value?.basis !== 'receipt' && (
        <Field label="Estimated value ($)" hint="Leave empty if unknown.">
          <input type="number" inputMode="decimal" step="0.01" min="0" value={estimate} onChange={(e) => setEstimate(e.target.value)} />
        </Field>
      )}
      {error && <p className="form-error">{error}</p>}
    </Sheet>
  );
}

/**
 * Fix the date on one purchase (Amanda, Dec 16). A receipt's purchases take
 * the receipt's date, so for those the receipt is where to change it; that
 * updates every piece from it at once.
 */
/** `ids`: every purchase record this line stands for (see purchaseLines); all are corrected together. */
function RedateSheet({ lot, ids, onClose }: { lot: Acquisition; ids: string[]; onClose: () => void }) {
  const { db } = useInventory();
  const actor = useActor();
  const [date, setDate] = useState(lot.acquiredOn ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fromReceipt = !!lot.receiptId;
  // Pieces entered without a receipt: source and price can be corrected too (Michael, Dec 20).
  const [source, setSource] = useState<Exclude<AcquisitionSource, 'receipt'>>(lot.source === 'receipt' ? 'unknown' : lot.source);
  const [costChoice, setCostChoice] = useState<'unknown' | 'zero' | 'paid'>(lot.cost.state === 'documented' ? 'paid' : lot.cost.state === 'zero' ? 'zero' : 'unknown');
  const [priceMode, setPriceMode] = useState<'each' | 'total'>('each');
  const [priceText, setPriceText] = useState(lot.cost.state === 'documented' ? ((lot.cost.unitCents ?? 0) / 100).toFixed(2) : '');
  const enteredCents = Math.round(Number.parseFloat(priceText) * 100);
  const unitCents = priceMode === 'total' && lot.units > 0 ? Math.round(enteredCents / lot.units) : enteredCents;
  const newCost: Cost | null =
    costChoice === 'paid' ? (Number.isFinite(unitCents) && unitCents >= 0 ? { state: 'documented', unitCents } : null) : { state: costChoice };
  const costChanged =
    !!newCost && (newCost.state !== lot.cost.state || (newCost.state === 'documented' && newCost.unitCents !== lot.cost.unitCents));
  const sourceChanged = !fromReceipt && source !== lot.source;
  const dateChanged = (date || null) !== (lot.acquiredOn ?? null);

  async function save() {
    if (!db || !actor) return;
    setBusy(true);
    setError(null);
    try {
      if (!fromReceipt && costChoice === 'paid' && !newCost) throw new Error('That price doesn’t look right.');
      if (!fromReceipt && (costChanged || sourceChanged)) {
        for (const lotId of ids) await revalueLot(db, actor, { lotId, source, cost: newCost! });
      }
      if (dateChanged) await redateLots(db, actor, { lotIds: ids, acquiredOn: date || null });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={fromReceipt ? 'Purchase date' : 'Edit purchase'}
      open
      onClose={onClose}
      footer={
        fromReceipt ? (
          <button className="btn btn--quiet" onClick={onClose}>
            Close
          </button>
        ) : (
          <>
            <button className="btn btn--quiet" onClick={onClose}>
              Cancel
            </button>
            <button className="btn" disabled={busy || !(dateChanged || costChanged || sourceChanged)} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </>
        )
      }
    >
      <p className="muted" style={{ margin: 0 }}>
        {lot.units} piece{lot.units === 1 ? '' : 's'} · {lot.acquiredOn ? formatDate(lot.acquiredOn) : 'date unknown'}
      </p>
      {fromReceipt ? (
        <p style={{ margin: 0 }}>
          These came from a receipt, so they use the receipt’s date. <Link to={`/receipts/${lot.receiptId}`}>Open the receipt</Link> and fix the date with
          Edit; every piece from it updates together.
        </p>
      ) : (
        <>
          <Field label="Where they came from">
            <select value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
              {(['unknown', 'yardSale', 'oldStock', 'gift', 'handmade'] as const).map((k) => (
                <option key={k} value={k}>
                  {SOURCE_LABEL[k]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Cost">
            <div className="chips">
              {(['unknown', 'zero', 'paid'] as const).map((c) => (
                <button key={c} type="button" className={`chip ${costChoice === c ? 'chip--on' : ''}`} aria-pressed={costChoice === c} onClick={() => setCostChoice(c)}>
                  {{ unknown: 'Unknown', zero: 'No cost', paid: 'Price paid' }[c]}
                </button>
              ))}
            </div>
          </Field>
          {costChoice === 'paid' && (
            <>
              {lot.units > 1 && (
                <div className="chips">
                  {(['each', 'total'] as const).map((m) => (
                    <button key={m} type="button" className={`chip ${priceMode === m ? 'chip--on' : ''}`} aria-pressed={priceMode === m} onClick={() => setPriceMode(m)}>
                      {m === 'each' ? 'Price per piece' : `Total for all ${lot.units}`}
                    </button>
                  ))}
                </div>
              )}
              <Field
                label={priceMode === 'total' ? `Total paid for ${lot.units} pieces` : 'Price per piece'}
                hint={priceMode === 'total' && newCost?.state === 'documented' ? `That’s ${money(newCost.unitCents ?? 0)} each.` : undefined}
              >
                <input type="number" inputMode="decimal" min="0" step="0.01" value={priceText} onChange={(e) => setPriceText(e.target.value)} placeholder="0.00" />
              </Field>
            </>
          )}
          <Field label="Date acquired" hint="Leave blank if you don’t know.">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <p className="muted" style={{ margin: 0 }}>
            If any of this item was retired, its cost is worked out again.
          </p>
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
