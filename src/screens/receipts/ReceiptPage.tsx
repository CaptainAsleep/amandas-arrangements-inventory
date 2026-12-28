import { Fragment, useEffect, useMemo, useState } from 'react';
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
import { UndoBlocked, redateReceiptLots } from '../../domain/stock';
import { locationName } from '../../data/model';
import { STATUS_LABELS } from '../../domain/types';
import { formatMoney, lineState, lineTotal, needsOverlapReview, parseMoney, remainingUnits, summarize, type ReceiptLine } from '../../domain/receipts';
import { reconcile, seamLabel, type Reconciliation, type ReconcileIssue } from '../../domain/reconcile';
import { buildTasks, canCombine, checklistCounts, ITEM_NUMBER_LABELS, normSku, storeSetting, type CatalogTask } from '../../domain/tasks';
import { combineTasks } from '../../data/taskOps';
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
import { LineEditSheet, skuOf, TaskLines, taskMeta, TaskSheet, taskTitle } from './LineSheets';
import { ReadPageSheet, type AddedPage } from './ReadPageSheet';
import { OverlapSheet, StoreSheet } from './ReviewSheets';
import { readerStatus } from '../../media/readReceipt';
import { usePortionItems, useReceipt, useStoredTasks, useStoreSettings } from './useReceipt';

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
  const stored = useStoredTasks(db, r.id);
  const portionItems = usePortionItems(db, r.id);
  const stores = useStoreSettings(db);
  const store = storeSetting(r.retailer, stores);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [reviewLine, setReviewLine] = useState<string | null>(null);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [view, setView] = useState<'tasks' | 'lines'>('tasks');
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [storeSheet, setStoreSheet] = useState(false);
  const [combineError, setCombineError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  /** A receipt line open for correcting (quantity, prices, delete). */
  const [fixLine, setFixLine] = useState<string | null>(null);
  /** Pages added in this visit, offered for reading (the rest of a long receipt). */
  const [added, setAdded] = useState<AddedPage[]>([]);
  const [readingPages, setReadingPages] = useState(false);
  const canRead = readerStatus() !== 'off';
  const s = summarize(r, lines);

  const { tasks, conflicts } = useMemo(() => buildTasks(lines, stored, { store, autoOff: r.autoOff, portionItems }), [lines, stored, store, r.autoOff, portionItems]);
  const counts = checklistCounts(tasks, lines);
  const rec = reconcile(r, lines);

  useEffect(() => {
    if (db && canEdit) void syncReceiptSummary(db, r, lines, counts.tasksRemaining);
  }, [db, canEdit, r, lines, counts.tasksRemaining]);

  useEffect(() => {
    if (queue) void queue.localPreviewFor({ kind: 'receipt', docId: r.id }).then(setPending);
  }, [queue, uploads, r.id]);

  const shownTasks = onlyOpen ? tasks.filter((t) => t.state !== 'resolved' || t.review) : tasks;
  const selected = tasks.find((t) => t.id === openTask) ?? null;
  const reviewing = lines.find((l) => l.id === reviewLine) ?? null;
  const taskOfLine = (id: string) => tasks.find((t) => t.lines.some((l) => l.id === id));
  const firstReview = tasks.find((t) => t.review)?.lines.find(needsOverlapReview);
  const hasNumbers = lines.some((l) => l.itemNumber);
  // An unknown store with repeated item numbers: offer the setting once, quietly (§6).
  const repeats =
    store.itemNumbers === 'unknown'
      ? new Set(
          lines
            .filter((l) => !l.excluded && l.class === 'inventory' && l.itemNumber)
            .map((l) => normSku(l.itemNumber))
            .filter((sku, i, all) => all.indexOf(sku) !== i),
        ).size
      : 0;

  function toggle(id: string) {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }

  async function combine() {
    if (!db) return;
    setCombineError(null);
    try {
      await combineTasks(
        db,
        r.id,
        tasks.filter((t) => picked.has(t.id)),
      );
      setPicked(new Set());
      setSelecting(false);
    } catch (e) {
      setCombineError((e as Error).message);
    }
  }

  const totalRows: [string, string][] = (
    [
      ['Inventory', s.inventoryCents ? formatMoney(s.inventoryCents) : ''],
      ['Supplies', s.suppliesCents ? formatMoney(s.suppliesCents) : ''],
      ['Personal (excluded)', s.personalCents ? formatMoney(s.personalCents) : ''],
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
              const fileId = await queue.enqueue({ kind: 'receipt', docId: r.id, receipt: { date: r.date ?? '', retailer: r.retailer } }, img, 'append');
              setAdded((a) => [...a, { img, fileId }]);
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
        {/* Tasks are the work; lines are the record; pieces are what goes in totes (§9). */}
        <div className="checklist-counts">
          <strong>
            {s.lines
              ? counts.tasksRemaining
                ? `${plural(counts.tasksRemaining, 'cataloging task')} remaining`
                : 'Every task is finished.'
              : 'Add each line from the receipt.'}
          </strong>
          {s.lines > 0 && (
            <span className="muted">
              {plural(counts.lines, 'receipt line')} · {plural(counts.piecesToPlace, 'piece')} to place
            </span>
          )}
        </div>
        {hasNumbers && (
          <p className="store-numbers muted">
            Item numbers at {store.name}: {ITEM_NUMBER_LABELS[store.itemNumbers]}
            {canEdit && (
              <>
                {' · '}
                <button className="link-button" onClick={() => setStoreSheet(true)}>
                  Change
                </button>
              </>
            )}
          </p>
        )}
        {repeats > 0 && canEdit && (
          <p className="notice store-hint">
            {repeats === 1 ? 'An item number appears' : `${repeats} item numbers appear`} on more than one line. If {store.name} prints one number per
            product, set its item numbers to Product-specific and those lines are combined for you.{' '}
            <button className="link-button" onClick={() => setStoreSheet(true)}>
              Set
            </button>
          </p>
        )}
        {conflicts.map((c) => (
          <p key={c.itemNumber} className="notice store-hint">
            #{c.itemNumber} is on {c.lines.length} lines{' '}
            {c.reason === 'descriptions' ? 'with different descriptions' : 'already used for different items'}, so they weren’t combined.
            Combine them yourself if they’re the same thing.
          </p>
        ))}
        {counts.reviews > 0 && firstReview && (
          <div className="notice notice--warn review-banner">
            <span>
              {counts.reviews === 1 ? 'One line' : `${counts.reviews} lines`} may be a repeat from overlapping photos. Check{' '}
              {counts.reviews === 1 ? 'it' : 'them'} before placing.
            </span>
            <button className="btn btn--small" onClick={() => setReviewLine(firstReview.id)}>
              Compare photos
            </button>
          </div>
        )}
        {s.lines > 0 && (
          <div className="checklist-tools">
            <div className="seg" role="radiogroup" aria-label="Show">
              {(
                [
                  ['tasks', 'Tasks'],
                  ['lines', 'Receipt lines'],
                ] as const
              ).map(([v, label]) => (
                <button key={v} role="radio" aria-checked={view === v} className={view === v ? 'seg--on' : ''} onClick={() => setView(v)}>
                  {label}
                </button>
              ))}
            </div>
            {view === 'tasks' && counts.tasksRemaining > 0 && counts.tasksRemaining < counts.tasks && (
              <label className="check check--small">
                <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Open only
              </label>
            )}
            {view === 'tasks' && canEdit && tasks.filter(canCombine).length > 1 && (
              <button
                className="btn btn--small btn--quiet"
                onClick={() => {
                  setSelecting(!selecting);
                  setPicked(new Set());
                  setCombineError(null);
                }}
              >
                {selecting ? 'Done' : 'Combine lines…'}
              </button>
            )}
          </div>
        )}
        {view === 'lines' && canEdit && s.lines > 0 && (
          <p className="muted line-fix__hint" style={{ marginTop: 0 }}>
            Tap a line to correct its quantity or price, or to delete it.
          </p>
        )}
        {selecting && (
          <div className="combine-bar" role="region" aria-label="Combine lines">
            <p className="combine-bar__help muted">
              Tick two or more lines that are the same product, so you catalog them once as one item. Each line keeps its own price. To fix or
              delete a line, tap Done and open the line.
            </p>
            <strong>{picked.size ? `${picked.size} chosen` : 'None chosen'}</strong>
            <span className="combine-bar__actions">
              <button
                className="btn btn--small btn--quiet"
                onClick={() => {
                  setSelecting(false);
                  setPicked(new Set());
                  setCombineError(null);
                }}
              >
                Cancel
              </button>
              <button className="btn btn--small" disabled={picked.size < 2} onClick={() => void combine()}>
                Combine {picked.size >= 2 ? picked.size : ''} lines
              </button>
            </span>
            {combineError && <span className="form-error">{combineError}</span>}
          </div>
        )}

        {view === 'tasks' ? (
          shownTasks.length ? (
            <ul className="rows">
              {shownTasks.map((t) => (
                <TaskRow
                  key={t.id}
                  task={t}
                  productName={t.productIds.length ? productById.get(t.productIds[0]!)?.name : undefined}
                  productThumb={t.productIds.length ? productById.get(t.productIds[0]!)?.photo?.thumb : undefined}
                  canOpen={canEdit || t.productIds.length > 0}
                  selecting={selecting}
                  eligible={canCombine(t)}
                  checked={picked.has(t.id)}
                  onToggle={() => toggle(t.id)}
                  onOpen={() => (t.review && canEdit ? setReviewLine(t.lines.find(needsOverlapReview)!.id) : setOpenTask(t.id))}
                  canEdit={canEdit}
                />
              ))}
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
          )
        ) : (
          <ul className="rows">
            {lines.map((l) => {
              const t = taskOfLine(l.id);
              const st = l.excluded ? 'resolved' : lineState(l);
              // The names she gave lead here too, not just the printed "CHRISTMAS" (Michael, Dec 20).
              const ids = [...new Set([...(l.productIds ?? []), ...(l.productId ? [l.productId] : [])])];
              const linked = ids.map((id) => productById.get(id)).filter((p) => p !== undefined);
              // A split line is several items: it stays as printed, and names them all rather than leading with one (Dec 28).
              const parts = t?.kind === 'split' ? tasks.filter((x) => x.lines.some((y) => y.id === l.id)) : null;
              const lead = parts ? undefined : linked[0];
              return (
                <li
                  key={l.id}
                  className={`row row--noimg line line--${l.class} line--${st}${l.excluded ? ' line--excluded' : ''}`}
                  onClick={(e) => {
                    if (fromControl(e) || (!canEdit && !l.overlap)) return;
                    if (l.overlap) setReviewLine(l.id);
                    else setFixLine(l.id);
                  }}
                >
                  <button
                    type="button"
                    className="line__main"
                    onClick={() => (l.overlap ? setReviewLine(l.id) : setFixLine(l.id))}
                    disabled={!canEdit && !l.overlap}
                  >
                    <span className="row__title">
                      {lead?.photo?.thumb && <StoredImage path={lead.photo.thumb} alt="" className="line__thumb" />}
                      <span className="muted">{l.seq}.</span> {lead ? lead.name : l.description || 'Line'}
                      {lead && linked.length > 1 ? <span className="muted"> + {linked.length - 1} more</span> : null}
                    </span>
                    <span className="card__meta">
                      {lead ? <span className="line__printed">{l.description}</span> : null}
                      {lead ? ' · ' : ''}
                      {l.itemNumber ? `#${l.itemNumber} · ` : ''}
                      {l.purchaseQty} × {formatMoney(l.actualPriceCents)}
                      {l.regularPriceCents ? ` (reg. ${formatMoney(l.regularPriceCents)})` : ''} = {formatMoney(lineTotal(l))}
                      {l.source?.section ? ` · section ${l.source.section}` : ''}
                      {l.excluded ? ` · photographed twice, counted once${l.overlap?.state === 'countOnce' ? ' (confirmed)' : ''}` : ''}
                      {!l.excluded && l.overlap?.state === 'review' ? ' · repeat or second purchase?' : ''}
                      {!l.excluded && l.overlap?.state === 'keepBoth' ? ' · kept as a separate purchase' : ''}
                    </span>
                    {parts && (
                      <span className="card__meta">
                        Split into {parts.length} items:{' '}
                        {parts.map((x) => `${x.units} ${taskTitle(x, x.productIds.length ? productById.get(x.productIds[0]!)?.name : undefined)}`).join(', ')}
                      </span>
                    )}
                  </button>
                  {canEdit && t && !l.excluded && (
                    <button type="button" className="text-btn line__open-task" onClick={() => (parts ? setView('tasks') : setOpenTask(t.id))}>
                      {parts ? 'See items ›' : 'Catalog ›'}
                    </button>
                  )}
                  <span className="line__state line__state--quiet">
                    {l.excluded ? 'Set aside' : l.class === 'supplies' ? 'Supplies' : l.class === 'personal' ? 'Personal' : st === 'resolved' ? 'Placed' : st === 'partial' ? `${remainingUnits(l)} left` : 'To do'}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {(s.lines > 0 || r.subtotalCents !== null || r.totalCents !== null) && (
        <ReconcileSection
          r={r}
          rec={rec}
          totalRows={totalRows}
          unallocated={s.unallocated}
          canEdit={canEdit}
          onReview={(id) => setReviewLine(id)}
          onOpenLine={(id) => {
            const t = taskOfLine(id);
            if (t) setOpenTask(t.id);
          }}
          onViewPhotos={() => r.files?.[0] && setViewing(r.files[0].id)}
          onEdit={() => setEditing(true)}
        />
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
            const t = taskOfLine(id);
            if (t) setOpenTask(t.id);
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
      {storeSheet && <StoreSheet retailer={r.retailer} setting={store} onClose={() => setStoreSheet(false)} />}
      {fixLine &&
        (() => {
          const l = lines.find((x) => x.id === fixLine);
          if (!l) return null;
          // A split line's items each have their own row under Tasks.
          const t = taskOfLine(l.id);
          return (
            <LineEditSheet
              receiptId={r.id}
              seq={l.seq}
              line={l}
              inSplit={t?.kind === 'split'}
              linkedIds={t?.kind === 'split' ? [] : [...new Set([...(l.productIds ?? []), ...(l.productId ? [l.productId] : [])])]}
              onClose={() => setFixLine(null)}
            />
          );
        })()}
      {adding && <LineEditSheet receiptId={r.id} seq={(lines.at(-1)?.seq ?? 0) + 1} onClose={() => setAdding(false)} />}
      {selected && !reviewing && (
        <TaskSheet
          receipt={r}
          task={selected}
          stored={stored}
          onClose={() => setOpenTask(null)}
          onReview={(id) => {
            setOpenTask(null);
            setReviewLine(id);
          }}
        />
      )}
      {reviewing && !viewing && (
        <OverlapSheet
          r={r}
          line={reviewing}
          lines={lines}
          stored={stored}
          onClose={() => setReviewLine(null)}
          onOpenPhoto={(id) => setViewing(id)}
        />
      )}
    </section>
  );
}

/** One cataloging task on the checklist (§9). */
function TaskRow({
  task: t,
  productName,
  productThumb,
  canOpen,
  canEdit,
  selecting,
  eligible,
  checked,
  onToggle,
  onOpen,
}: {
  task: CatalogTask;
  productName?: string;
  /** The linked item's photo, so a cataloged receipt can be checked at a glance (Dec 20). */
  productThumb?: string | null;
  canOpen: boolean;
  canEdit: boolean;
  selecting: boolean;
  eligible: boolean;
  checked: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const line = t.lines[0]!;
  const sku = skuOf(t);
  const label = taskStateLabel(t);
  return (
    <li
      className={`row row--noimg line line--${t.cls === 'mixed' ? 'inventory' : t.cls} line--${t.state}${t.review ? ' line--review' : ''}${selecting ? ' row--select' : ''}`}
      onClick={(e) => {
        // The whole card is the tap target, not just its text (Amanda, Dec 15).
        if (fromControl(e)) return;
        if (selecting) {
          if (eligible) onToggle();
        } else if (canOpen) onOpen();
      }}
    >
      {selecting && (
        <input type="checkbox" className="row__pick" disabled={!eligible} checked={checked} onChange={onToggle} aria-label={`Choose ${t.description || 'line'}`} />
      )}
      <button type="button" className="line__main" onClick={selecting ? (eligible ? onToggle : undefined) : onOpen} disabled={!canOpen && !selecting}>
        {/* Once an item is chosen its own name leads; the printed text stays for reference (Dec 15 §2). */}
        <span className="row__title">
          {productThumb && <StoredImage path={productThumb} alt="" className="line__thumb" />}
          {taskTitle(t, productName)}
          {productName && t.productIds.length > 1 ? <span className="muted"> + {t.productIds.length - 1} more</span> : null}
          {t.kind === 'auto' && <span className="tag tag--quiet">Combined</span>}
          {t.kind === 'combine' && <span className="tag tag--quiet">Combined by you</span>}
        </span>
        <span className="card__meta">
          {t.description && taskTitle(t, productName) !== t.description ? (
            <>
              <span className="line__printed">{t.description}</span>
              {' · '}
            </>
          ) : null}
          {t.kind === 'line' ? (
            <>
              {line.itemNumber ? `#${line.itemNumber} · ` : ''}
              {line.purchaseQty} × {formatMoney(line.actualPriceCents)}
              {line.regularPriceCents ? ` (reg. ${formatMoney(line.regularPriceCents)})` : ''} = {formatMoney(lineTotal(line))}
              {line.class === 'inventory' && line.expectedUnits !== line.purchaseQty ? ` · ${line.expectedUnits} pieces` : ''}
            </>
          ) : (
            <>
              {sku ? `#${sku} · ` : ''}
              {taskMeta(t)}
            </>
          )}
        </span>
      </button>
      <button
        type="button"
        className="line__state"
        onClick={selecting ? undefined : onOpen}
        disabled={selecting || !canOpen}
        aria-label={`${t.description || 'Line'}: ${label}. Open`}
      >
        {label}
        {canEdit && !selecting && t.cls === 'inventory' && (t.state !== 'resolved' || t.review) && <span aria-hidden="true"> ›</span>}
      </button>
      <span />
      {t.lines.length > 1 && <TaskLines task={t} />}
    </li>
  );
}

/** A tap that already landed on a control inside the card is handled there. */
function fromControl(e: { target: EventTarget }): boolean {
  return !!(e.target as HTMLElement).closest('button, input, a, select, details, label');
}

function taskStateLabel(t: CatalogTask): string {
  if (t.review) return 'Check repeat';
  if (t.cls === 'supplies') return 'Supplies';
  if (t.cls === 'personal') return 'Personal';
  if (t.state === 'resolved') return 'Placed';
  return t.state === 'partial' ? `${t.remaining} left` : 'To do';
}

/** Printed vs calculated, the difference, and what could explain it (brief §3). */
function ReconcileSection({
  r,
  rec,
  totalRows,
  unallocated,
  canEdit,
  onReview,
  onOpenLine,
  onViewPhotos,
  onEdit,
}: {
  r: ReceiptDoc;
  rec: Reconciliation;
  totalRows: [string, string][];
  unallocated: boolean;
  canEdit: boolean;
  onReview: (lineId: string) => void;
  onOpenLine: (lineId: string) => void;
  onViewPhotos: () => void;
  onEdit: () => void;
}) {
  const d = rec.differenceCents;
  const rows: [string, string][] = [
    ...(rec.printedSubtotalCents !== null ? [['Printed subtotal', formatMoney(rec.printedSubtotalCents)] as [string, string]] : []),
    [`Calculated from lines${rec.unknownAmountLines ? ` (${plural(rec.unknownAmountLines, 'line')} without an amount)` : ''}`, formatMoney(rec.calculatedSubtotalCents)],
    ...(d !== null && d !== 0 ? [['Difference', `${d > 0 ? '' : '−'}${formatMoney(Math.abs(d))}`] as [string, string]] : []),
    ...(r.discountCents ? [['Receipt discount', `−${formatMoney(r.discountCents)}`] as [string, string]] : []),
    ...(rec.printedTaxCents !== null ? [['Printed tax', formatMoney(rec.printedTaxCents)] as [string, string]] : []),
    ...(rec.printedTotalCents !== null ? [['Printed total', formatMoney(rec.printedTotalCents)] as [string, string]] : []),
  ];
  const explained = rec.issues.filter((i) => (i.kind === 'excluded' || i.kind === 'review') && i.explains);
  const basisWord = rec.basis === 'subtotal' ? 'subtotal' : 'total';
  return (
    <div className="section">
      <h2>Totals</h2>
      <dl className="facts">
        {rows.map(([k, v]) => (
          <Fragment key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </Fragment>
        ))}
      </dl>
      {d === 0 && (
        <p className="muted">
          ✓ Lines match the printed {basisWord}
          {rec.matchedAfterDiscount ? ' (after the receipt discount)' : ''}.
        </p>
      )}
      {d !== null && d !== 0 && (
        <div className="notice notice--warn">
          <p style={{ margin: 0 }}>
            {d > 0
              ? `Lines come to ${formatMoney(d)} less than the printed ${basisWord}.`
              : `Lines come to ${formatMoney(-d)} more than the printed ${basisWord}.`}{' '}
            {!explained.length && !rec.issues.some((i) => i.kind === 'unread' || i.kind === 'gap' || i.kind === 'doubled') &&
              (d > 0 ? 'A line may be missing or mistyped.' : 'A line may be doubled or mistyped.')}
          </p>
        </div>
      )}
      {rec.issues.length > 0 && (
        <ul className="reconcile-issues">
          {rec.issues.map((i, k) => (
            <li key={k}>
              <IssueText i={i} differenceCents={d} />
              {i.kind === 'excluded' && i.line.overlap?.state === 'countOnce' ? (
                <span className="reconcile-issues__actions">
                  <span className="tag tag--done">✓ Confirmed duplicate</span>
                  <button className="link-button" onClick={() => onReview(i.line.id)}>
                    Review
                  </button>
                </span>
              ) : (
                (i.kind === 'excluded' || i.kind === 'review' || i.kind === 'keptBoth') && (
                  <span className="reconcile-issues__actions">
                    {i.kind === 'excluded' && <span className="tag tag--todo">Not checked</span>}
                    <button className="link-button" onClick={() => onReview(i.line.id)}>
                      {i.kind === 'review' ? 'Compare photos' : 'Review'}
                    </button>
                  </span>
                )
              )}
              {i.kind === 'doubled' && canEdit && (
                <span className="reconcile-issues__actions">
                  {i.lines.map((l, n) => (
                    <button key={l.id} className="link-button" onClick={() => onOpenLine(l.id)}>
                      Open {n === 0 ? 'first' : 'second'}
                    </button>
                  ))}
                </span>
              )}
              {(i.kind === 'unread' || i.kind === 'gap' || i.kind === 'loneMark' || i.kind === 'markConflict') && (r.files?.length ?? 0) > 0 && (
                <button className="link-button" onClick={onViewPhotos}>
                  View photos
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {totalRows.length > 0 && (
        <dl className="facts facts--quiet">
          {totalRows.map(([k, v]) => (
            <Fragment key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      {unallocated && <p className="muted">Tax and receipt discounts are kept as printed, not yet spread across items.</p>}
      {r.subtotalCents === null && r.totalCents === null && canEdit && (
        <button className="link-button" onClick={onEdit}>
          Add the printed subtotal to check the lines
        </button>
      )}
    </div>
  );
}

function IssueText({ i, differenceCents: d }: { i: ReconcileIssue; differenceCents: number | null }) {
  switch (i.kind) {
    case 'excluded':
      return (
        <span>
          {i.explains ? 'One potentially duplicated' : 'A'} {formatMoney(i.cents)} purchase{i.line.description ? ` (${i.line.description})` : ''} was set
          aside as photographed twice {seamLabel(i.line.overlap?.seam)}.
          {i.explains && i.line.overlap?.state !== 'countOnce'
            ? i.together
              ? ' Together with the other lines set aside, it makes up exactly the difference: check none was bought twice.'
              : ' Its amount is exactly the difference: check it was not bought twice.'
            : ''}
        </span>
      );
    case 'review':
      return (
        <span>
          {i.line.description || 'A line'} ({formatMoney(i.cents)}) {seamLabel(i.line.overlap?.seam)} may be a repeat or a second purchase, and is
          counted twice for now.{i.explains ? ' Counting it once would match the printed amount.' : ''}
        </span>
      );
    case 'keptBoth':
      return (
        <span>
          {i.line.description || 'A line'} ({formatMoney(i.cents)}) was kept as a second purchase, and is exactly the extra
          {d !== null ? ` ${formatMoney(-d)}` : ''}.
        </span>
      );
    case 'unread':
      return (
        <span>
          {i.from === i.to ? `Section ${i.from}` : `Sections ${i.from}–${i.to}`} couldn’t be read{i.why ? ` (${i.why})` : ''}, so lines there may be missing.
          Add them as a page or with Add line.
        </span>
      );
    case 'gap':
      return (
        <span>
          Sections {i.upper} and {i.lower} don’t seem to overlap: a line between them may not have been photographed.
        </span>
      );
    case 'loneMark':
      return (
        <span>
          The margin mark “{i.mark}” was found in only one photo {seamLabel([i.upper, i.lower])}, so it couldn’t line them up. Check that it shows in
          both photos.
        </span>
      );
    case 'markConflict':
      return (
        <span>
          The margin mark “{i.mark}” is in both photos {seamLabel([i.upper, i.lower])}, but the lines beside it don’t match. Check the photos there.
        </span>
      );
    case 'unknownAmounts':
      return <span>{plural(i.count, 'line')} without an amount, so the lines can’t be checked yet.</span>;
    case 'doubled':
      return (
        <span>
          <strong>{i.lines[0].description || 'A line'}</strong> appears twice at exactly the difference. If it was only bought once, delete one.
        </span>
      );
  }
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
  const actor = useActor();
  const [saving, setSaving] = useState(false);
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
    setSaving(true);
    try {
      await updateReceipt(db, r.id, {
        retailer: f.retailer.trim(),
        storeLocation: f.storeLocation.trim(),
        date: f.date || null,
        notes: f.notes,
        ...amounts,
      });
      // A corrected date carries through to the purchase history of every piece
      // already placed or matched from this receipt (Amanda, Dec 16).
      if ((f.date || null) !== (r.date ?? null) && actor) await redateReceiptLots(db, actor, r.id, f.date || null);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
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
          <button className="btn" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save'}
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
      <Field label="Date" hint={f.date !== (r.date ?? '') ? 'Pieces already placed from this receipt will show the new date in their purchase history.' : undefined}>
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
