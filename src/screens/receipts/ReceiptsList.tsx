import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useInventory } from '../../data/InventoryProvider';
import { addLines, createReceipt, newLineId } from '../../data/receiptOps';
import { joinNotes, linesFromJoin, readingMeta } from '../../data/readingLines';
import { formatMoney, lineTotal } from '../../domain/receipts';
import { useAuth } from '../../lib/auth';
import { StoredImage } from '../../media/StoredImage';
import { CaptureButton } from '../../media/CaptureButton';
import { type ProcessedImage } from '../../media/process';
import { MAX_SECTIONS, planReading, readSections, readerStatus, readingFailureReason, type BatchedReading } from '../../media/readReceipt';
import { readingIsEmpty, type ReceiptReading } from '../../media/receiptReading';
import type { JoinedLine } from '../../media/overlap';
import { useUploads } from '../../media/UploadsProvider';
import { Sheet } from '../../ui/Sheet';
import { Empty, Field } from '../../ui/controls';
import { PageHeader } from '../../ui/PageHeader';
import { Icon } from '../../components/Icon';
import { formatDate, plural } from '../../lib/format';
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
              <li key={r.id} className="row-item">
                {/* The whole card, the "to finish" tag included, opens the receipt (Amanda, Dec 15). */}
                <Link className="row row--link" to={`/receipts/${r.id}`}>
                {first?.thumb ? (
                  <StoredImage path={first.thumb} alt="" />
                ) : (
                  <div className="img-placeholder" aria-label={first ? 'PDF receipt' : 'No photo'}>
                    {first ? 'PDF' : <Icon name="receipt" size={24} />}
                  </div>
                )}
                <div className="row__main">
                  <span className="row__title">{r.retailer || 'Unnamed store'}</span>
                  <div className="card__meta">
                    {r.date ? formatDate(r.date) : 'No date'}
                    {r.storeLocation ? ` · ${r.storeLocation}` : ''} · {formatMoney(r.totalCents)}
                  </div>
                </div>
                {r.status === 'complete' ? (
                  <span className="tag">Done</span>
                ) : (
                  <span className="tag tag--draft">
                    {r.lineCount ? `${r.openTasks ?? r.openLines} to ${r.openTasks !== undefined ? 'catalog' : 'finish'}` : 'No lines yet'}
                    <span aria-hidden="true"> ›</span>
                  </span>
                )}
                </Link>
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

type Step = 'capture' | 'sections' | 'reading' | 'review';

interface Section {
  img: ProcessedImage;
  url: string | null;
}

/**
 * R01c: photo first. A short receipt is one photo; a long one is photographed
 * top to bottom in overlapping sections, all read together. A PDF is read as
 * is. Amanda checks what was read, then the receipt is saved with every
 * section filed as a page under the confirmed store and date.
 */
function NewReceiptSheet({ onClose }: { onClose: () => void }) {
  const { db } = useInventory();
  const { queue } = useUploads();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('capture');
  const [sections, setSections] = useState<Section[]>([]);
  const [read, setRead] = useState<'none' | 'some' | 'failed' | 'off'>('none');
  const [retailer, setRetailer] = useState('');
  const [storeLocation, setStoreLocation] = useState('');
  const [date, setDate] = useState(today());
  const [totals, setTotals] = useState<Pick<ReceiptReading, 'subtotalCents' | 'discountCents' | 'taxCents' | 'totalCents'> | null>(null);
  const [items, setItems] = useState<JoinedLine[]>([]);
  const [why, setWhy] = useState<string | null>(null);
  /** Batches done / total while a long receipt is read in parts. */
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  /** The reading, batch by batch: a failed batch can be retried on its own (brief §1). */
  const [result, setResult] = useState<BatchedReading | null>(null);
  const [retrying, setRetrying] = useState<number | null>(null);
  const [keepItems, setKeepItems] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reader = readerStatus();
  const isPdf = sections.length === 1 && sections[0]!.img.contentType === 'application/pdf';

  // Free the thumbnails' memory when the sheet closes.
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  function clearReading() {
    setWhy(null);
    setResult(null);
    setProgress(null);
    setRead('none');
    setRetailer('');
    setStoreLocation('');
    setDate(today());
    setTotals(null);
    setItems([]);
    setKeepItems(true);
    setError(null);
  }

  function addSection(p: ProcessedImage) {
    const url = p.thumb ? URL.createObjectURL(p.thumb) : null;
    if (url) urls.current.push(url);
    const next = [...sections, { img: p, url }];
    setSections(next);
    // A PDF is complete on its own: read it straight away.
    if (p.contentType === 'application/pdf' && next.length === 1) void readAll(next);
    else setStep('sections');
  }

  function removeSection(i: number) {
    const next = sections.filter((_, j) => j !== i);
    setSections(next);
    if (!next.length) setStep('capture');
  }

  /** Takes in a reading's result; store, place and date only fill fields still empty (a retry never overwrites Amanda's edits). */
  function apply(res: BatchedReading, first: boolean) {
    const r = res.reading;
    setResult(res);
    if (readingIsEmpty(r)) {
      setRead('failed');
      setWhy(res.failed[0]?.why ?? 'Nothing readable came back from the photo.');
      return;
    }
    setRead('some');
    if (r.retailer && (first || !retailer.trim())) setRetailer(r.retailer);
    if (r.storeLocation && (first || !storeLocation.trim())) setStoreLocation(r.storeLocation);
    if (r.date && first) setDate(r.date);
    setItems(res.join.lines);
    if (r.subtotalCents !== null || r.taxCents !== null || r.totalCents !== null || r.discountCents !== null) setTotals(r);
  }

  async function readAll(list: Section[] = sections) {
    clearReading();
    if (reader === 'off') {
      setRead('off');
      setStep('review');
      return;
    }
    setStep('reading');
    try {
      apply(
        await readSections(
          list.map((x) => x.img),
          'receipt',
          (done, of) => setProgress(of > 1 ? { done, of } : null),
        ),
        true,
      );
    } catch (e) {
      console.warn('Receipt reading failed', e);
      setRead('failed');
      setWhy(readingFailureReason(e));
    }
    setStep('review');
  }

  /** Reads one failed batch again from the photos already taken; the batches that worked are kept as read. */
  async function retry(index: number) {
    if (!result) return;
    setRetrying(index);
    try {
      apply(await readSections(sections.map((x) => x.img), 'receipt', undefined, { previous: result.batches, only: [index] }), false);
    } catch (e) {
      console.warn('Retry failed', e);
    }
    setRetrying(null);
  }

  async function create() {
    if (!db || !retailer.trim()) return;
    setBusy(true);
    setError(null);
    let id: string;
    // Page ids are made now so each line can point at the photo it was read from.
    const fileIds = sections.map(() => crypto.randomUUID());
    try {
      id = await createReceipt(db, { retailer, storeLocation, date: date || null, ...(totals ?? {}) });
      if (keepItems && result && items.length) {
        const rid = id;
        const { lines } = linesFromJoin(result.join, {
          newId: () => newLineId(db, rid),
          fileIdFor: (sec) => (sec ? (fileIds[sec - 1] ?? null) : null),
        });
        await addLines(db, id, lines, 1, { reading: readingMeta(result.join, result.failed, sections.length, null) });
      } else if (result?.failed.length) {
        await addLines(db, id, [], 1, { reading: readingMeta(result.join, result.failed, sections.length, null) });
      }
    } catch (e) {
      setBusy(false);
      setError((e as Error).message || 'Couldn’t save the receipt. Try again.');
      return;
    }
    if (queue) {
      // In order, so the pages keep the receipt's top-to-bottom order.
      for (const [i, x] of sections.entries())
        await queue.enqueue({ kind: 'receipt', docId: id, receipt: { date: date || '', retailer: retailer.trim() } }, x.img, 'append', fileIds[i]);
    }
    navigate(`/receipts/${id}`);
  }

  const n = sections.length;
  const footer =
    step === 'review' ? (
      <>
        <button
          className="btn btn--quiet"
          disabled={busy}
          onClick={() => {
            clearReading();
            setStep(n ? (isPdf ? 'capture' : 'sections') : 'capture');
            if (isPdf) setSections([]);
          }}
        >
          Back
        </button>
        <button className="btn" disabled={!retailer.trim() || busy} onClick={() => void create()}>
          {busy ? 'Saving…' : 'Save receipt'}
        </button>
      </>
    ) : step === 'sections' ? (
      <>
        <button className="btn btn--quiet" onClick={onClose}>
          Cancel
        </button>
        <button className="btn" onClick={() => void readAll()}>
          {reader === 'off' ? 'Next' : n > 1 ? `Read ${n} sections` : 'Read receipt'}
        </button>
      </>
    ) : (
      <button className="btn btn--quiet" onClick={onClose}>
        Cancel
      </button>
    );

  const strip = (removable: boolean) => (
    <ol className="section-strip" aria-label="Receipt sections">
      {sections.map((x, i) => (
        <li key={i}>
          {x.url ? <img src={x.url} alt={`Section ${i + 1}`} /> : <span className="section-strip__file">PDF</span>}
          {n > 1 && <span className="section-strip__n">{i + 1}</span>}
          {removable && (
            <button type="button" className="section-strip__remove" aria-label={`Remove section ${i + 1}`} onClick={() => removeSection(i)}>
              ×
            </button>
          )}
        </li>
      ))}
    </ol>
  );

  return (
    <Sheet title="New receipt" open onClose={onClose} footer={footer}>
      {step === 'capture' && (
        <>
          <p className="muted" style={{ margin: 0 }}>
            {reader === 'off'
              ? 'Start with a photo or PDF of the receipt.'
              : 'Start with a photo or PDF. The store, date and each line are read from it for you to check.'}
          </p>
          <CaptureButton label="Photograph receipt" allowPdf onCaptured={(p) => addSection(p)} />
          <button
            className="btn btn--quiet btn--small"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => {
              clearReading();
              setStep('review');
            }}
          >
            No photo? Enter it by hand
          </button>
        </>
      )}

      {step === 'sections' && (
        <>
          {strip(true)}
          <p className="muted" style={{ margin: 0 }}>
            {n === 1
              ? 'Long receipt? Photograph the next part too, overlapping the last photo a little. Go top to bottom.'
              : `${n} sections, top to bottom. Add more if any part is missing, overlapping each a little.`}
          </p>
          <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
            Tip: before each photo, write a number in the margin near the bottom of the frame (1, 2, 3…), so it shows in this photo and the next.
            Keep it off the printed words and amounts, and press folds flat.
          </p>
          {n < MAX_SECTIONS ? (
            <CaptureButton label="Add another section" onCaptured={(p) => addSection(p)} />
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              That’s the most for one receipt before saving. Add any remaining part as a page after saving.
            </p>
          )}
          {n > 1 && planReading(sections.map((x) => x.img)).length > 1 && (
            <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
              Read in {planReading(sections.map((x) => x.img)).length} parts, then joined in order.
            </p>
          )}
        </>
      )}

      {step === 'reading' && (
        <div role="status" aria-live="polite">
          {strip(false)}
          <p className="reading-status">
            {progress
              ? `Reading ${n} sections in ${progress.of} parts… ${progress.done} of ${progress.of} done.`
              : n > 1
                ? `Reading ${n} sections… this can take up to a minute.`
                : 'Reading the receipt…'}
          </p>
        </div>
      )}

      {step === 'review' && (
        <>
          {n > 0 && (
            <>
              {strip(false)}
              <p className="muted" style={{ margin: 0 }}>
                {read === 'some' && 'Read from the receipt. Check each field before saving.'}
                {read === 'failed' && 'Couldn’t read this one. Fill in the store and date.'}
                {read === 'failed' && why && <span className="read-why">Reason: {why}</span>}
                {result && <ReadingNotes res={result} retrying={retrying} onRetry={(i) => void retry(i)} />}
                {read === 'off' && `${n > 1 ? 'Photos' : 'Photo'} ready. Fill in the store and date.`}
              </p>
            </>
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
                <input type="checkbox" checked={keepItems} onChange={(e) => setKeepItems(e.target.checked)} /> Add the{' '}
                {plural(items.filter((l) => !l.excluded).length, 'line')} read from the receipt
              </label>
              {keepItems && (
                <>
                  <ReadLinesList items={items} />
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

/** What a reading of several photos left to know: batches to retry, overlaps counted once or to check (brief §1–2). */
export function ReadingNotes({ res, retrying, onRetry }: { res: BatchedReading; retrying: number | null; onRetry: (index: number) => void }) {
  const { countedOnce, toReview, byMark, loneMarks, markConflicts } = joinNotes(res.join);
  return (
    <>
      {res.failed.map((f) => (
        <span key={f.index} className="read-why read-retry">
          <span>
            {f.from === f.to ? `Section ${f.from}` : `Sections ${f.from}–${f.to}`} couldn’t be read ({f.why}).
          </span>
          <button type="button" className="btn btn--small btn--quiet" disabled={retrying !== null} onClick={() => onRetry(f.index)}>
            {retrying === f.index ? 'Reading…' : 'Try again'}
          </button>
        </span>
      ))}
      {countedOnce > 0 && (
        <span className="read-why">
          {countedOnce === 1 ? 'One line was' : `${countedOnce} lines were`} photographed twice where sections overlap and{' '}
          {countedOnce === 1 ? 'is' : 'are'} counted once. Both readings are kept on the receipt.
        </span>
      )}
      {byMark > 0 && (
        <span className="read-why">
          {byMark === 1 ? 'One photo join was' : `${byMark} photo joins were`} lined up by your margin marks.
        </span>
      )}
      {loneMarks.length > 0 && (
        <span className="read-why">
          {loneMarks.length === 1 ? `The margin mark “${loneMarks[0]}” was` : `The margin marks ${loneMarks.map((m) => `“${m}”`).join(', ')} were`} found in
          only one photo. Check that each shows in both photos.
        </span>
      )}
      {markConflicts.length > 0 && (
        <span className="read-why">
          {markConflicts.map((m) => `“${m}”`).join(', ')}: in both photos, but the lines beside {markConflicts.length === 1 ? 'it' : 'them'} don’t
          match. Those photos were joined by their print instead.
        </span>
      )}
      {toReview > 0 && (
        <span className="read-why">
          {toReview === 1 ? 'One line' : `${toReview} lines`} at a photo join may be a repeat or a second purchase. You’ll choose on the
          receipt.
        </span>
      )}
    </>
  );
}

/** Lines as read, with repeats set aside and possible repeats marked. */
export function ReadLinesList({ items }: { items: JoinedLine[] }) {
  return (
    <ul className="read-lines" aria-label="Lines read from the receipt">
      {items.map((l, i) => (
        <li key={i} className={l.excluded ? 'read-lines__excluded' : l.pair?.state === 'review' ? 'read-lines__review' : undefined}>
          <span>
            {l.purchaseQty > 1 ? `${l.purchaseQty} × ` : ''}
            {l.description}
            {l.excluded && <span className="muted"> · photographed twice, counted once</span>}
            {!l.excluded && l.pair?.state === 'review' && <span className="read-lines__flag"> · repeat or second purchase?</span>}
          </span>
          <span>{formatMoney(lineTotal(l))}</span>
        </li>
      ))}
    </ul>
  );
}
