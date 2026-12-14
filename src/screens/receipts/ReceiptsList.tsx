import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useInventory } from '../../data/InventoryProvider';
import { createReceipt } from '../../data/receiptOps';
import { formatMoney } from '../../domain/receipts';
import { useAuth } from '../../lib/auth';
import { StoredImage } from '../../media/StoredImage';
import { Sheet } from '../../ui/Sheet';
import { Empty, Field } from '../../ui/controls';
import { PageHeader } from '../../ui/PageHeader';
import { Icon } from '../../components/Icon';
import { formatDate } from '../../lib/format';
import { useAllLines, useReceipts } from './useReceipt';

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** R01: searchable Receipts section; unfinished receipts first so work resumes easily (R02). */
export function ReceiptsList() {
  const { db } = useInventory();
  const { canEdit } = useAuth();
  const receipts = useReceipts(db);
  const lines = useAllLines(db);
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);

  const list = useMemo(() => {
    if (!receipts) return [];
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return receipts
      .filter((r) => {
        if (!words.length) return true;
        const hay = [
          r.retailer,
          r.storeLocation,
          r.date ?? '',
          r.notes,
          formatMoney(r.totalCents),
          ...(lines.get(r.id) ?? []).flatMap((l) => [l.description, l.itemNumber]),
        ]
          .join(' ')
          .toLowerCase();
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => {
        const open = (x: typeof a) => (x.status === 'complete' ? 1 : 0);
        return open(a) - open(b) || (b.date ?? '').localeCompare(a.date ?? '');
      });
  }, [receipts, lines, q]);

  return (
    <section>
      <PageHeader
        title="Receipts"
        actions={
          canEdit && (
            <button className="btn btn--small" onClick={() => setCreating(true)}>
              New receipt
            </button>
          )
        }
      />
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Store, date, item, item number or amount" aria-label="Search receipts" />
      <div style={{ height: '1rem' }} />
      {receipts === null ? (
        <p className="muted">Loading…</p>
      ) : list.length ? (
        <ul className="rows">
          {list.map((r) => {
            const first = r.files?.[0];
            return (
              <li key={r.id} className="row">
                {first?.thumb ? (
                  <StoredImage path={first.thumb} alt="" />
                ) : (
                  <div className="img-placeholder" aria-label={first ? 'PDF receipt' : 'No photo'}>
                    {first ? 'PDF' : <Icon name="receipt" size={24} />}
                  </div>
                )}
                <div className="row__main">
                  <Link className="row__title" to={`/receipts/${r.id}`}>
                    {r.retailer || 'Unnamed store'}
                  </Link>
                  <div className="card__meta">
                    {r.date ? formatDate(r.date) : 'No date'}
                    {r.storeLocation ? ` · ${r.storeLocation}` : ''} · {formatMoney(r.totalCents)}
                  </div>
                </div>
                {r.status === 'complete' ? (
                  <span className="tag">Done</span>
                ) : (
                  <span className="tag tag--draft">{r.lineCount ? `${r.openLines} to finish` : 'No lines yet'}</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty>
          {q ? 'No receipt matches.' : 'No receipts yet.'}
          {!q && canEdit && (
            <div>
              <button className="btn" onClick={() => setCreating(true)}>
                Enter a receipt
              </button>
            </div>
          )}
        </Empty>
      )}
      {creating && <NewReceiptSheet onClose={() => setCreating(false)} />}
    </section>
  );
}

function NewReceiptSheet({ onClose }: { onClose: () => void }) {
  const { db } = useInventory();
  const navigate = useNavigate();
  const [retailer, setRetailer] = useState('');
  const [storeLocation, setStoreLocation] = useState('');
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  async function create() {
    if (!db || !retailer.trim()) return;
    setBusy(true);
    const id = await createReceipt(db, { retailer, storeLocation, date: date || null });
    navigate(`/receipts/${id}`);
  }
  return (
    <Sheet
      title="New receipt"
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={!retailer.trim() || busy} onClick={() => void create()}>
            Next: photo
          </button>
        </>
      }
    >
      <p className="muted" style={{ margin: 0 }}>
        Store and date first, so the photo is filed under them.
      </p>
      <Field label="Store">
        <input type="text" value={retailer} onChange={(e) => setRetailer(e.target.value)} placeholder="Hobby Lobby" autoFocus />
      </Field>
      <Field label="Location (optional)">
        <input type="text" value={storeLocation} onChange={(e) => setStoreLocation(e.target.value)} placeholder="Okemos" />
      </Field>
      <Field label="Date">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
    </Sheet>
  );
}
