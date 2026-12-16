import { useEffect, useState } from 'react';
import { useInventory } from '../../data/InventoryProvider';
import { addLines, updateReceipt, type ReceiptDoc } from '../../data/receiptOps';
import { formatMoney, lineTotal, type ReceiptLine } from '../../domain/receipts';
import { type ProcessedImage } from '../../media/process';
import { readSections, readingFailureReason } from '../../media/readReceipt';
import { markDuplicates, readingIsEmpty, type ReadLine, type ReceiptReading } from '../../media/receiptReading';
import { Sheet } from '../../ui/Sheet';

/**
 * Reads the item lines off pages added to a receipt after it was saved
 * (the rest of a long receipt). Lines that look like ones already on the
 * receipt start unticked; Amanda chooses what to add.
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
  pages: ProcessedImage[];
  onDone: () => void;
  onClose: () => void;
}) {
  const { db } = useInventory();
  const [state, setState] = useState<'reading' | 'review' | 'failed'>('reading');
  const [found, setFound] = useState<{ line: ReadLine; duplicate: boolean; keep: boolean }[]>([]);
  const [header, setHeader] = useState<Partial<ReceiptReading>>({});
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Read once, against the receipt as it was when the sheet opened: live updates must not trigger a second (paid) reading.
  const [start] = useState(() => ({ r, lines, pages }));
  useEffect(() => {
    let live = true;
    const { r, lines, pages } = start;
    void (async () => {
      try {
        const { reading, failed } = await readSections(pages, lines.length ? 'page' : 'receipt');
        if (!live) return;
        if (failed.length) setWhy(failed.map((f) => `Pages ${f.from}–${f.to} couldn’t be read (${f.why}).`).join(' '));
        if (readingIsEmpty(reading)) return setState('failed');
        setFound(markDuplicates(reading.items, lines).map((x) => ({ ...x, keep: !x.duplicate })));
        // Only fill header fields the receipt doesn't have yet; never overwrite what Amanda entered.
        const fill: Partial<ReceiptReading> = {};
        if (r.subtotalCents === null && reading.subtotalCents !== null) fill.subtotalCents = reading.subtotalCents;
        if (r.discountCents === null && reading.discountCents) fill.discountCents = reading.discountCents;
        if (r.taxCents === null && reading.taxCents !== null) fill.taxCents = reading.taxCents;
        if (r.totalCents === null && reading.totalCents !== null) fill.totalCents = reading.totalCents;
        setHeader(fill);
        setState('review');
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
  }, [start]);

  const chosen = found.filter((x) => x.keep).map((x) => x.line);
  const fills = Object.entries(header) as [keyof ReceiptReading, number][];

  async function add() {
    if (!db) return;
    setBusy(true);
    setError(null);
    try {
      const nextSeq = (lines.reduce((m, l) => Math.max(m, l.seq), 0) || 0) + 1;
      await addLines(db, r.id, chosen, nextSeq);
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
            <button className="btn" disabled={busy || (!chosen.length && !fills.length)} onClick={() => void add()}>
              {busy ? 'Adding…' : chosen.length ? `Add ${chosen.length} line${chosen.length === 1 ? '' : 's'}` : 'Save totals'}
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
        <p style={{ margin: 0 }}>Couldn’t read any lines from {pages.length > 1 ? 'these pages' : 'this page'}. Add them with Add line.
          {why && <span className="read-why">Reason: {why}</span>}
        </p>
      )}
      {state === 'review' && (
        <>
          {why && <p className="read-why" style={{ margin: 0 }}>{why}</p>}
          {found.length ? (
            <ul className="pick-lines" aria-label="Lines read from the page">
              {found.map((x, i) => (
                <li key={i}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={x.keep}
                      onChange={(e) => setFound(found.map((y, j) => (j === i ? { ...y, keep: e.target.checked } : y)))}
                    />
                    <span className="pick-lines__text">
                      {x.line.purchaseQty > 1 ? `${x.line.purchaseQty} × ` : ''}
                      {x.line.description}
                      {x.duplicate && <span className="muted"> · already on the receipt?</span>}
                    </span>
                    <span>{formatMoney(lineTotal(x.line))}</span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p style={{ margin: 0 }}>No item lines on {pages.length > 1 ? 'these pages' : 'this page'}.</p>
          )}
          {found.some((x) => x.duplicate) && (
            <p className="muted reading__totals">
              Unticked lines match ones already on the receipt, likely from overlapping photos. Tick one only if it was really rung up
              twice.
            </p>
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
