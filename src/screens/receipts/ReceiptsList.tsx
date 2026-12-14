import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useInventory } from '../../data/InventoryProvider';
import { addLines, createReceipt } from '../../data/receiptOps';
import { formatMoney, lineTotal } from '../../domain/receipts';
import { useAuth } from '../../lib/auth';
import { StoredImage } from '../../media/StoredImage';
import { CaptureButton } from '../../media/CaptureButton';
import type { ProcessedImage } from '../../media/process';
import { readReceipt, readerStatus } from '../../media/readReceipt';
import { readingIsEmpty, type ReadLine, type ReceiptReading } from '../../media/receiptReading';
import { useUploads } from '../../media/UploadsProvider';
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
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Store, date, item, item number or amount"
        aria-label="Search receipts"
      />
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
                Add a receipt
              </button>
            </div>
          )}
        </Empty>
      )}
      {creating && <NewReceiptSheet onClose={() => setCreating(false)} />}
    </section>
  );
}

type Step = 'capture' | 'reading' | 'review';

/**
 * R01c: photo first. The photo is read for store, location, date and totals,
 * Amanda checks what was read, and the receipt is saved with the photo filed
 * under the confirmed store and date. Manual entry always works.
 */
function NewReceiptSheet({ onClose }: { onClose: () => void }) {
  const { db } = useInventory();
  const { queue } = useUploads();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('capture');
  const [img, setImg] = useState<ProcessedImage | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [read, setRead] = useState<'none' | 'some' | 'failed' | 'off'>('none');
  const [retailer, setRetailer] = useState('');
  const [storeLocation, setStoreLocation] = useState('');
  const [date, setDate] = useState(today());
  const [totals, setTotals] = useState<Pick<ReceiptReading, 'subtotalCents' | 'discountCents' | 'taxCents' | 'totalCents'> | null>(null);
  const [items, setItems] = useState<ReadLine[]>([]);
  const [keepItems, setKeepItems] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reader = readerStatus();

  /** Back to the photo step: forget the photo and everything read from it. */
  function back() {
    setImg(null);
    setThumbUrl(null);
    setRead('none');
    setRetailer('');
    setStoreLocation('');
    setDate(today());
    setTotals(null);
    setItems([]);
    setKeepItems(true);
    setError(null);
    setStep('capture');
  }

  useEffect(
    () => () => {
      if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    },
    [thumbUrl],
  );

  async function captured(p: ProcessedImage) {
    setImg(p);
    setThumbUrl(p.thumb ? URL.createObjectURL(p.thumb) : null);
    if (reader === 'off') {
      setRead('off');
      setStep('review');
      return;
    }
    setStep('reading');
    try {
      // Send the original when it's a PDF or a reasonable size; otherwise the 1600px preview.
      const small = p.original.size <= 7_000_000 || !p.preview;
      const r = await readReceipt(small ? p.original : p.preview!, small ? p.contentType : 'image/jpeg');
      if (readingIsEmpty(r)) setRead('failed');
      else {
        setRead('some');
        if (r.retailer) setRetailer(r.retailer);
        if (r.storeLocation) setStoreLocation(r.storeLocation);
        if (r.date) setDate(r.date);
        setItems(r.items);
        if (r.subtotalCents !== null || r.taxCents !== null || r.totalCents !== null || r.discountCents !== null) setTotals(r);
      }
    } catch (e) {
      console.warn('Receipt reading failed', e);
      setRead('failed');
    }
    setStep('review');
  }

  async function create() {
    if (!db || !retailer.trim()) return;
    setBusy(true);
    setError(null);
    let id: string;
    try {
      id = await createReceipt(db, { retailer, storeLocation, date: date || null, ...(totals ?? {}) });
      if (keepItems && items.length) await addLines(db, id, items);
    } catch (e) {
      setBusy(false);
      setError((e as Error).message || 'Couldn’t save the receipt. Try again.');
      return;
    }
    if (img && queue)
      await queue.enqueue(
        {
          kind: 'receipt',
          docId: id,
          receipt: { date: date || '', retailer: retailer.trim() },
        },
        img,
        'append',
      );
    navigate(`/receipts/${id}`);
  }

  const footer =
    step === 'review' ? (
      <>
        <button className="btn btn--quiet" disabled={busy} onClick={back}>
          {img ? 'Back: retake' : 'Back'}
        </button>
        <button className="btn" disabled={!retailer.trim() || busy} onClick={() => void create()}>
          {busy ? 'Saving…' : 'Save receipt'}
        </button>
      </>
    ) : (
      <button className="btn btn--quiet" onClick={onClose}>
        Cancel
      </button>
    );

  return (
    <Sheet title="New receipt" open onClose={onClose} footer={footer}>
      {step === 'capture' && (
        <>
          <p className="muted" style={{ margin: 0 }}>
            {reader === 'off'
              ? 'Start with a photo or PDF of the receipt.'
              : 'Start with a photo or PDF. The store, location and date are read from it for you to check.'}
          </p>
          <CaptureButton label="Photograph receipt" allowPdf onCaptured={(p) => captured(p)} />
          <button
            className="btn btn--quiet btn--small"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => {
              setRead('none');
              setStep('review');
            }}
          >
            No photo? Enter it by hand
          </button>
        </>
      )}

      {step === 'reading' && (
        <div className="reading" role="status" aria-live="polite">
          {thumbUrl ? (
            <img src={thumbUrl} alt="" className="reading__thumb" />
          ) : (
            <span className="reading__thumb reading__thumb--file">PDF</span>
          )}
          <span>Reading the receipt…</span>
        </div>
      )}

      {step === 'review' && (
        <>
          {img && (
            <div className="reading">
              {thumbUrl ? (
                <img src={thumbUrl} alt="Receipt photo" className="reading__thumb" />
              ) : (
                <span className="reading__thumb reading__thumb--file">PDF</span>
              )}
              <span className="muted">
                {read === 'some' && 'Read from the receipt. Check each field before saving.'}
                {read === 'failed' && 'Couldn’t read this one. Fill in the store and date.'}
                {read === 'off' && 'Photo ready. Fill in the store and date.'}
              </span>
            </div>
          )}
          <Field label="Store">
            <input
              type="text"
              value={retailer}
              onChange={(e) => setRetailer(e.target.value)}
              placeholder="Hobby Lobby"
              autoFocus={!retailer}
            />
          </Field>
          <Field label="Location (optional)">
            <input type="text" value={storeLocation} onChange={(e) => setStoreLocation(e.target.value)} placeholder="Okemos, MI" />
          </Field>
          <Field label="Date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          {totals && (
            <p className="muted reading__totals">
              Also read:{' '}
              {[
                totals.subtotalCents !== null && `subtotal ${formatMoney(totals.subtotalCents)}`,
                totals.discountCents ? `discount ${formatMoney(totals.discountCents)}` : null,
                totals.taxCents !== null && `tax ${formatMoney(totals.taxCents)}`,
                totals.totalCents !== null && `total ${formatMoney(totals.totalCents)}`,
              ]
                .filter(Boolean)
                .join(' · ')}
              . You can change these on the receipt.
            </p>
          )}
          {items.length > 0 && (
            <div className="field">
              <label className="check">
                <input type="checkbox" checked={keepItems} onChange={(e) => setKeepItems(e.target.checked)} /> Add the {items.length} line
                {items.length === 1 ? '' : 's'} read from the receipt
              </label>
              {keepItems && (
                <>
                  <ul className="read-lines" aria-label="Lines read from the receipt">
                    {items.map((l, i) => (
                      <li key={i}>
                        <span>
                          {l.purchaseQty > 1 ? `${l.purchaseQty} × ` : ''}
                          {l.description}
                        </span>
                        <span>{formatMoney(lineTotal(l))}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="muted reading__totals">
                    Each line is a single piece per unit bought. Open a pack’s line to set how many pieces it holds.
                  </p>
                </>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
        </>
      )}
    </Sheet>
  );
}
