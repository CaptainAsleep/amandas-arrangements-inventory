import { useEffect, useState } from 'react';
import { useInventory } from '../../data/InventoryProvider';
import { addLines, newLineId, updateReceipt, type ReceiptDoc } from '../../data/receiptOps';
import { linesFromJoin, readingMeta } from '../../data/readingLines';
import { formatMoney, included, type ReceiptLine } from '../../domain/receipts';
import { type ProcessedImage } from '../../media/process';
import { readSections, readingFailureReason, type BatchedReading } from '../../media/readReceipt';
import { readingIsEmpty, type ReceiptReading } from '../../media/receiptReading';
import { MAX_OVERLAP } from '../../media/overlap';
import { Sheet } from '../../ui/Sheet';
import { plural } from '../../lib/format';
import { ReadLinesList, ReadingNotes } from './ReceiptsList';

export interface AddedPage {
  img: ProcessedImage;
  /** The receipt page it was saved as (files[].id). */
  fileId: string;
}

/**
 * Reads the item lines off pages added to a receipt after it was saved (the
 * rest of a long receipt). The first new photo is compared with the end of
 * the receipt as saved: a line photographed twice is counted once, and a
 * possible repeat is flagged for Amanda on the checklist (brief §2). Every
 * reading is kept, so nothing is lost if the call was wrong.
 */
export function ReadPageSheet({
  r,
  lines,
  pages,
  onDone,
  onClose,
}: {
  r: ReceiptDoc;
  lines: ReceiptLine[];
  pages: AddedPage[];
  onDone: () => void;
  onClose: () => void;
}) {
  const { db } = useInventory();
  const [state, setState] = useState<'reading' | 'review' | 'failed'>('reading');
  const [result, setResult] = useState<BatchedReading | null>(null);
  const [retrying, setRetrying] = useState<number | null>(null);
  const [header, setHeader] = useState<Partial<ReceiptReading>>({});
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Read once, against the receipt as it was when the sheet opened: live updates must not trigger a second (paid) reading.
  const [start] = useState(() => {
    const tail = lines
      .filter(included)
      .sort((a, b) => a.seq - b.seq)
      .slice(-MAX_OVERLAP)
      .map((l) => ({ id: l.id, line: { ...l, mark: l.source?.mark ?? null } }));
    return { r, lines, pages, tail };
  });
  const offset = start.r.reading?.sections ?? Math.max(0, (start.r.files?.length ?? 0) - start.pages.length);

  function take(res: BatchedReading) {
    const { r } = start;
    setResult(res);
    const reading = res.reading;
    if (readingIsEmpty(reading)) {
      setWhy(res.failed[0]?.why ?? null);
      setState('failed');
      return;
    }
    // Only fill header fields the receipt doesn't have yet; never overwrite what Amanda entered.
    const fill: Partial<ReceiptReading> = {};
    if (r.subtotalCents === null && reading.subtotalCents !== null) fill.subtotalCents = reading.subtotalCents;
    if (r.discountCents === null && reading.discountCents) fill.discountCents = reading.discountCents;
    if (r.taxCents === null && reading.taxCents !== null) fill.taxCents = reading.taxCents;
    if (r.totalCents === null && reading.totalCents !== null) fill.totalCents = reading.totalCents;
    setHeader(fill);
    setState('review');
  }

  useEffect(() => {
    let live = true;
    const { lines, pages, tail } = start;
    void (async () => {
      try {
        const res = await readSections(
          pages.map((p) => p.img),
          lines.length ? 'page' : 'receipt',
          undefined,
          { existing: tail },
        );
        if (live) take(res);
      } catch (e) {
        console.warn('Page reading failed', e);
        if (live) {
          setWhy(readingFailureReason(e));
          setState('failed');
        }
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  async function retry(index: number) {
    if (!result) return;
    setRetrying(index);
    try {
      take(
        await readSections(
          start.pages.map((p) => p.img),
          start.lines.length ? 'page' : 'receipt',
          undefined,
          { existing: start.tail, previous: result.batches, only: [index] },
        ),
      );
    } catch (e) {
      console.warn('Retry failed', e);
    }
    setRetrying(null);
  }

  const items = result?.join.lines ?? [];
  const counted = items.filter((l) => !l.excluded);
  const fills = Object.entries(header) as [keyof ReceiptReading, number][];

  async function add() {
    if (!db || !result) return;
    setBusy(true);
    setError(null);
    try {
      const nextSeq = (start.lines.reduce((m, l) => Math.max(m, l.seq), 0) || 0) + 1;
      const { lines: toAdd, touch } = linesFromJoin(result.join, {
        newId: () => newLineId(db, r.id),
        fileIdFor: (sec) => (sec ? (start.pages[sec - 1]?.fileId ?? null) : null),
        sectionOffset: offset,
      });
      await addLines(db, r.id, toAdd, nextSeq, {
        touch,
        reading: readingMeta(result.join, result.failed, start.pages.length, start.r.reading, offset),
      });
      if (fills.length) await updateReceipt(db, r.id, header as Partial<ReceiptDoc>);
      onDone();
    } catch (e) {
      setBusy(false);
      setError((e as Error).message || 'Couldn’t add the lines. Try again.');
    }
  }

  const label: Record<string, string> = { subtotalCents: 'subtotal', discountCents: 'discount', taxCents: 'tax', totalCents: 'total' };

  return (
    <Sheet
      title={pages.length > 1 ? 'Read the new pages' : 'Read the new page'}
      open
      onClose={onClose}
      footer={
        state === 'review' ? (
          <>
            <button className="btn btn--quiet" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button className="btn" disabled={busy || (!items.length && !fills.length)} onClick={() => void add()}>
              {busy ? 'Adding…' : counted.length ? `Add ${plural(counted.length, 'line')}` : items.length ? 'Save readings' : 'Save totals'}
            </button>
          </>
        ) : (
          <button className="btn btn--quiet" onClick={onClose}>
            {state === 'failed' ? 'OK' : 'Cancel'}
          </button>
        )
      }
    >
      {state === 'reading' && (
        <p className="reading-status" role="status">
          Reading {pages.length > 1 ? `${pages.length} pages` : 'the page'}…
        </p>
      )}
      {state === 'failed' && (
        <p style={{ margin: 0 }}>
          Couldn’t read any lines from {pages.length > 1 ? 'these pages' : 'this page'}. Add them with Add line.
          {why && <span className="read-why">Reason: {why}</span>}
        </p>
      )}
      {state === 'review' && result && (
        <>
          <p className="muted" style={{ margin: 0 }}>
            <ReadingNotes res={result} retrying={retrying} onRetry={(i) => void retry(i)} />
          </p>
          {items.length ? (
            <ReadLinesList items={items} />
          ) : (
            <p style={{ margin: 0 }}>No item lines on {pages.length > 1 ? 'these pages' : 'this page'}.</p>
          )}
          {fills.length > 0 && (
            <p className="muted reading__totals">Also fills in the {fills.map(([k, v]) => `${label[k]} ${formatMoney(v)}`).join(', ')}.</p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </Sheet>
  );
}
