import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useInventory } from '../data/InventoryProvider';
import { locationName, missingForComplete, placePath, termName, type Product } from '../data/model';
import { updateProduct } from '../data/ops';
import { STATUS_LABELS, type Acquisition, type Retirement, type Status } from '../domain/types';
import type { VocabListKey } from '../domain/vocab';
import { useAuth } from '../lib/auth';
import { CaptureButton } from '../media/CaptureButton';
import { StoredImage } from '../media/StoredImage';
import { useUploads } from '../media/UploadsProvider';
import { Sheet } from '../ui/Sheet';
import { Empty, Field } from '../ui/controls';
import { ChangeSheet } from './ChangeSheet';
import { ProductFields, type ProductDraft } from './ProductFields';

const SOURCE_LABEL: Record<string, string> = {
  receipt: 'Receipt',
  unknown: 'Source not recorded yet',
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
  if (!p) return <p>Item not found. <Link to="/find">Back</Link></p>;
  return <ProductView p={p} />;
}

function ProductView({ p }: { p: Product }) {
  const { db, vocab, holdings, locationById, placeById } = useInventory();
  const { canEdit } = useAuth();
  const { queue, summary } = useUploads();
  const [editing, setEditing] = useState(false);
  const [changing, setChanging] = useState<{ locationId: string; status: Status; qty: number } | null>(null);
  const [lots, setLots] = useState<Acquisition[]>([]);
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
  const tags = (key: VocabListKey, ids: string[]) => ids.map((i) => <span key={key + i} className="tag">{termName(vocab, key, i)}</span>);

  return (
    <section>
      <p className="eyebrow" style={{ margin: 0 }}>
        <Link to="/find">Items</Link>
      </p>
      <div className="page-head">
        <h1>{p.name}</h1>
        {canEdit && (
          <button className="btn btn--quiet btn--small" onClick={() => setEditing(true)}>
            Edit
          </button>
        )}
      </div>
      <StoredImage className="hero-photo" path={p.photo?.preview} localUrl={localPhoto} alt={p.name} />
      {canEdit && queue && (
        <CaptureButton label={p.photo || localPhoto ? 'Replace photo' : 'Take photo'} onCaptured={(img) => queue.enqueue({ kind: 'product', docId: p.id }, img, 'replace').then(() => undefined)} />
      )}

      <p className="totals">
        <strong>{p.ownedQty}</strong> owned · <strong>{p.availableQty}</strong> available
      </p>
      {missing.length > 0 && (
        <p className="notice" style={{ marginTop: 0 }}>
          Draft: still needs {missing.join(', ')}.
        </p>
      )}
      <div>
        {p.kind === 'arrangement' && <span className="tag">Arrangement</span>}
        {tags('types', p.typeIds)}
        {tags('colors', p.colors)}
        {tags('seasons', p.seasons)}
        {tags('holidays', p.holidays)}
        {p.packingGroupId && <span className="tag">Packs with: {termName(vocab, 'packingGroups', p.packingGroupId)}</span>}
        {p.categoryId && <span className="tag">{termName(vocab, 'categories', p.categoryId)}</span>}
        {tags('designRoles', p.designRoles)}
        {tags('characteristics', p.characteristics)}
      </div>
      {p.description && <p>{p.description}</p>}
      {p.kind === 'arrangement' && (
        <p className="muted">
          Value: {p.value?.cents != null ? `${money(p.value.cents)} (${p.value.basis === 'estimate' ? 'estimate' : 'from receipt'})` : 'unknown'}
        </p>
      )}

      <div className="section">
        <h2>Where they are</h2>
        {here.length ? (
          <ul className="rows">
            {here.map((h) => {
              const loc = locationById.get(h.locationId);
              const link = loc?.kind === 'tote' ? `/totes/${loc.code}` : `/staging/${h.locationId}`;
              return (
                <li key={h.id} className="row row--noimg">
                  <div className="row__main">
                    <Link className="row__title" to={link}>
                      {loc ? locationName(loc) : h.locationId}
                    </Link>
                    <div className="card__meta">
                      {loc?.kind === 'tote' ? placePath(placeById, loc.placeId) || 'Place not set' : 'Staging'}
                      {h.status !== 'available' && <span className="tag tag--status" style={{ marginLeft: '0.5rem' }}>{STATUS_LABELS[h.status]}</span>}
                    </div>
                  </div>
                  <span className="row__qty">{h.qty}</span>
                  {canEdit ? (
                    <button className="btn btn--quiet btn--small" onClick={() => setChanging({ locationId: h.locationId, status: h.status, qty: h.qty })}>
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
            {[...lots]
              .sort((a, b) => (a.acquiredOn ?? '').localeCompare(b.acquiredOn ?? '') || a.seq - b.seq)
              .map((l) => (
                <li key={l.id} className="row row--noimg">
                  <div className="row__main">
                    <span className="row__title">{SOURCE_LABEL[l.source] ?? l.source}{l.retailer ? ` · ${l.retailer}` : ''}</span>
                    <div className="card__meta">
                      {l.acquiredOn ?? 'Date unknown'} ·{' '}
                      {l.cost.state === 'documented' ? `${money(l.cost.unitCents ?? 0)} each` : l.cost.state === 'zero' ? 'No cost' : 'Cost unknown'}
                    </div>
                  </div>
                  <span className="row__qty">{l.units}</span>
                  <span />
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
                      {r.date} · cost {money(r.costRetiredCents)}
                      {r.unknownCostUnits ? ` + ${r.unknownCostUnits} of unknown cost` : ''} · {r.method === 'manual' ? 'chosen purchases' : 'oldest first'}
                    </div>
                  </div>
                  <span className="row__qty">{r.qty}</span>
                  <span />
                </li>
              ))}
          </ul>
        </div>
      )}

      {editing && <EditProductSheet p={p} onClose={() => setEditing(false)} />}
      {changing && <ChangeSheet productId={p.id} locationId={changing.locationId} status={changing.status} max={changing.qty} onClose={() => setChanging(null)} />}
    </section>
  );
}

function EditProductSheet({ p, onClose }: { p: Product; onClose: () => void }) {
  const { db } = useInventory();
  const [draft, setDraft] = useState<ProductDraft>({
    name: p.name,
    description: p.description,
    kind: p.kind,
    categoryId: p.categoryId,
    typeIds: p.typeIds,
    designRoles: p.designRoles,
    characteristics: p.characteristics,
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
    const { kind: _k, ...fields } = draft;
    void _k;
    const patch: Parameters<typeof updateProduct>[2] = { ...fields, name: draft.name.trim() };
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
