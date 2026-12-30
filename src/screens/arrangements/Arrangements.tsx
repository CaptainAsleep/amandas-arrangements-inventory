import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useInventory } from '../../data/InventoryProvider';
import {
  CATALOG_LABELS,
  arrangementContainer,
  arrangementWhere,
  locationLink,
  locationName,
  placePath,
  summarizeArrangement,
  termName,
  wherePieces,
  type HoldingRow,
  type Location,
  type Product,
} from '../../data/model';
import { noteToteChange, updateLocation } from '../../data/ops';
import { moveArrangement, transfer } from '../../domain/stock';
import { STATUS_LABELS } from '../../domain/types';
import { useActor, useAuth } from '../../lib/auth';
import { plural } from '../../lib/format';
import { PhotoBlock } from '../../media/PhotoBlock';
import { StoredImage } from '../../media/StoredImage';
import { useUploads } from '../../media/UploadsProvider';
import { Empty, Field, QtyStepper } from '../../ui/controls';
import { PageHeader } from '../../ui/PageHeader';
import { ProductPicker } from '../../ui/ProductPicker';
import { Sheet } from '../../ui/Sheet';
import { AddItemSheet } from '../AddItemSheet';
import { Contents } from '../Contents';
import { ArrangementSheet, WithinSelect, withinFrom, withinValue } from './ArrangementSheet';

function CatalogTag({ a }: { a: Location }) {
  const c = a.catalog ?? 'partial';
  return <span className={`tag ${c === 'partial' ? 'tag--draft' : 'tag--done'}`}>{CATALOG_LABELS[c]}</span>;
}

/** Every arrangement, wherever it is (Amanda, Dec 16). */
export function ArrangementsList() {
  const { ready, locations, locationById, holdings, productById } = useInventory();
  const { canEdit } = useAuth();
  const [making, setMaking] = useState(false);
  const list = locations.filter((l) => l.kind === 'arrangement' && l.status === 'active').sort((a, b) => a.label.localeCompare(b.label));

  return (
    <section>
      <PageHeader
        title="Arrangements"
        subtitle="Finished arrangements kept intact. Each piece keeps its own count, purchases and cost, and moves with the arrangement."
        actions={
          canEdit && (
            <button className="btn btn--small" onClick={() => setMaking(true)}>
              + New
            </button>
          )
        }
      />
      {!ready ? (
        <p className="muted">Loading…</p>
      ) : !list.length ? (
        <Empty>No arrangements yet. Make one here, or from “Where” when placing pieces from a receipt.</Empty>
      ) : (
        <ul className="rows">
          {list.map((a) => {
            const s = summarizeArrangement(a.id, holdings, productById);
            return (
              <li key={a.id} className="row">
                <StoredImage path={a.photo?.thumb} alt="" />
                <div className="row__main">
                  <Link className="row__title" to={`/arrangements/${a.id}`}>
                    {a.label}
                  </Link>
                  <div className="card__meta">
                    {arrangementWhere(a, locationById)} · {plural(s.pieces, 'piece')}
                  </div>
                  <div>
                    <CatalogTag a={a} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {making && <ArrangementSheet onClose={() => setMaking(false)} />}
    </section>
  );
}

export function ArrangementPage() {
  const { id } = useParams();
  const { ready, locationById } = useInventory();
  const a = id ? locationById.get(id) : undefined;
  if (!ready) return <p className="muted">Loading…</p>;
  if (!a || a.kind !== 'arrangement') {
    return (
      <p>
        Not found. <Link to="/arrangements">Back</Link>
      </p>
    );
  }
  return <ArrangementView a={a} />;
}

function ArrangementView({ a }: { a: Location }) {
  const { db, vocab, holdings, productById, locationById, placeById } = useInventory();
  const { canEdit } = useAuth();
  const { queue, summary: uploads } = useUploads();
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [bringing, setBringing] = useState(false);
  const [localPhoto, setLocalPhoto] = useState<string | null>(null);
  const s = summarizeArrangement(a.id, holdings, productById);
  const container = arrangementContainer(a, locationById);
  const catalog = a.catalog ?? 'partial';

  useEffect(() => {
    if (!queue) return;
    void queue.localPreviewFor({ kind: 'location', docId: a.id }).then(setLocalPhoto);
  }, [queue, uploads, a.id]);

  const whereLine =
    a.within?.kind === 'home' ? (
      'On display at home'
    ) : container ? (
      <>
        In <Link to={locationLink(container)}>{locationName(container)}</Link>
        {container.kind === 'tote' && container.placeId ? ` · ${placePath(placeById, container.placeId)}` : ''}
      </>
    ) : (
      'Where not set'
    );

  const seasons = (a.seasons ?? []).map((sid) => termName(vocab, 'seasons', sid)).filter(Boolean);
  const colors = s.colors.map((c) => termName(vocab, 'colors', c)).filter(Boolean);

  return (
    <section>
      <PageHeader
        back={{ to: '/arrangements', label: 'Arrangements' }}
        title={a.label || 'Arrangement'}
        subtitle={
          <>
            {whereLine} · {plural(s.pieces, 'piece')} recorded
          </>
        }
        actions={
          canEdit && (
            <button className="btn btn--quiet btn--small" onClick={() => setEditing(true)}>
              Edit
            </button>
          )
        }
      />
      <div className="detail">
        <div className="detail__side">
          <PhotoBlock
            path={a.photo?.preview}
            original={a.photo?.original}
            localUrl={localPhoto}
            alt={`Photo of ${a.label}`}
            canEdit={canEdit}
            emptyLabel="Photograph this arrangement"
            onCaptured={async (img) => {
              if (queue) await queue.enqueue({ kind: 'location', docId: a.id }, img, 'replace');
            }}
          />
        </div>
        <div>
          <div className="arr-status">
            <CatalogTag a={a} />
            {canEdit && db && (
              <button
                className="btn btn--quiet btn--small"
                onClick={() => void updateLocation(db, a.id, { catalog: catalog === 'partial' ? 'complete' : 'partial' })}
              >
                {catalog === 'partial' ? 'Mark fully cataloged' : 'Mark partially cataloged'}
              </button>
            )}
          </div>
          {catalog === 'partial' && (
            <p className="muted" style={{ marginTop: '0.25rem' }}>
              Only the pieces recorded so far are counted below. This never stops a receipt being finished or the arrangement being moved.
            </p>
          )}

          <dl className="details">
            <dt>Where</dt>
            <dd>
              {whereLine}
              {canEdit && (
                <div>
                  <button className="link-button" onClick={() => setMoving(true)}>
                    Move or deploy
                  </button>
                </div>
              )}
            </dd>
            <dt>Pieces</dt>
            <dd>
              {s.pieces}
              {s.kinds > 0 && ` · ${plural(s.kinds, 'item')}`}
              {catalog === 'partial' && ' so far'}
            </dd>
            {colors.length > 0 && (
              <>
                <dt>Colors</dt>
                <dd>
                  {colors.join(', ')}
                  {catalog === 'partial' && ' (from pieces recorded so far)'}
                </dd>
              </>
            )}
            {seasons.length > 0 && (
              <>
                <dt>Seasons</dt>
                <dd>{seasons.join(', ')}</dd>
              </>
            )}
          </dl>
          {a.description && <p>{a.description}</p>}

          <div className="section">
            <h2>Pieces in it</h2>
            {canEdit && (
              <div className="arr-actions">
                <button className="btn btn--small btn--quiet" onClick={() => setBringing(true)}>
                  + From inventory
                </button>
                <button className="btn btn--small btn--quiet" onClick={() => setAdding(true)}>
                  + New pieces
                </button>
              </div>
            )}
            <Contents locationId={a.id} emptyText="No pieces recorded yet. Add the ones you know now; the rest can come later." />
            {s.pieces > 0 && (
              <p className="muted" style={{ marginTop: '0.5rem' }}>
                These pieces count toward what you own, but not toward what’s available individually. Use Change to take any out and choose where they go.
              </p>
            )}
          </div>
        </div>
      </div>

      {editing && <ArrangementSheet arrangement={a} onClose={() => setEditing(false)} />}
      {moving && <MoveArrangementSheet a={a} onClose={() => setMoving(false)} />}
      {adding && <AddItemSheet locationId={a.id} onClose={() => setAdding(false)} />}
      {bringing && <BringInSheet a={a} onClose={() => setBringing(false)} />}
    </section>
  );
}

/** Move or deploy the whole arrangement; its pieces go with it. */
function MoveArrangementSheet({ a, onClose }: { a: Location; onClose: () => void }) {
  const { db, holdings, productById, locationById } = useInventory();
  const actor = useActor();
  const [to, setTo] = useState(withinValue(a.within));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pieces = summarizeArrangement(a.id, holdings, productById).pieces;
  const same = to === withinValue(a.within);

  async function move() {
    const dest = withinFrom(to);
    if (!db || !actor || !dest) return;
    setBusy(true);
    setError(null);
    try {
      await moveArrangement(db, actor, { arrangementId: a.id, from: a.within ?? null, to: dest });
      const prev = arrangementContainer(a, locationById);
      await Promise.all([
        prev ? noteToteChange(db, prev.id) : null,
        dest.kind === 'location' ? noteToteChange(db, dest.id, { added: true }) : null,
      ]);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={`Move ${a.label}`}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={busy || !to || same} onClick={() => void move()}>
            {busy ? 'Moving…' : 'Move arrangement'}
          </button>
        </>
      }
    >
      <p className="muted" style={{ margin: 0 }}>
        Now: {arrangementWhere(a, locationById)}. All {plural(pieces, 'piece')} recorded in it move too; counts, purchases and costs don’t change.
      </p>
      <Field label="To">
        <WithinSelect value={to} onChange={setTo} />
      </Field>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}

/** Put pieces already in inventory into this arrangement (a move, using the same ledger). */
function BringInSheet({ a, onClose }: { a: Location; onClose: () => void }) {
  const { db, holdings, locationById, placeById } = useInventory();
  const actor = useActor();
  const [product, setProduct] = useState<Product | null>(null);
  const [from, setFrom] = useState<HoldingRow | null>(null);
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = useMemo(
    () => (product ? holdings.filter((h) => h.productId === product.id && h.locationId !== a.id && h.qty > 0) : []),
    [holdings, product, a.id],
  );

  async function bring() {
    if (!db || !actor || !product || !from) return;
    setBusy(true);
    setError(null);
    try {
      await transfer(db, actor, {
        productId: product.id,
        qty,
        from: { locationId: from.locationId, status: from.status },
        to: { locationId: a.id, status: from.status },
      });
      await noteToteChange(db, from.locationId);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={`Add to ${a.label}`}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={() => (product ? (setProduct(null), setFrom(null)) : onClose())}>
            {product ? 'Back' : 'Cancel'}
          </button>
          {product && (
            <button className="btn" disabled={busy || !from} onClick={() => void bring()}>
              {busy ? 'Saving…' : `Move ${qty} in`}
            </button>
          )}
        </>
      }
    >
      {!product ? (
        <ProductPicker label="Which item is in it?" onPick={(p) => (setProduct(p), setFrom(null), setQty(1))} />
      ) : (
        <>
          <p style={{ margin: 0 }}>
            <strong>{product.name}</strong> · take them from:
          </p>
          {!options.length ? (
            <Empty>None of these are recorded anywhere else. Use “New pieces” instead.</Empty>
          ) : (
            <div className="chips__list" role="radiogroup" aria-label="Take them from">
              {options.map((h) => {
                const w = wherePieces(h.locationId, locationById, placeById);
                const on = from?.id === h.id;
                return (
                  <button
                    key={h.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`chip ${on ? 'chip--on' : ''}`}
                    onClick={() => (setFrom(h), setQty(Math.min(qty, h.qty) || 1))}
                  >
                    {w.name} ×{h.qty}
                    {h.status !== 'available' ? ` · ${STATUS_LABELS[h.status]}` : ''}
                  </button>
                );
              })}
            </div>
          )}
          {from && (
            <Field label="How many">
              <QtyStepper value={qty} onChange={setQty} max={from.qty} />
            </Field>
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
