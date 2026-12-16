import { useMemo, useState } from 'react';
import { useInventory } from '../data/InventoryProvider';
import { locationName, type Product } from '../data/model';
import { noteToteChange, updateProduct } from '../data/ops';
import { addStock, createProduct, newOpId, type AcquisitionInput } from '../domain/stock';
import { STATUSES, STATUS_LABELS, type AcquisitionSource, type Status } from '../domain/types';
import { useActor } from '../lib/auth';
import { CaptureButton } from '../media/CaptureButton';
import { StoredImage } from '../media/StoredImage';
import { useUploads } from '../media/UploadsProvider';
import type { ProcessedImage } from '../media/process';
import { Sheet } from '../ui/Sheet';
import { Field, QtyStepper } from '../ui/controls';
import { LocationSelect } from '../ui/pickers';
import { EMPTY_DRAFT, ProductFields, type ProductDraft } from './ProductFields';

type Step = 'pick' | 'new' | 'qty';

const SOURCES: { id: AcquisitionSource; label: string; hint: string }[] = [
  { id: 'unknown', label: 'Not sure yet', hint: 'A receipt found later can be matched without counting twice.' },
  { id: 'oldStock', label: 'Old stock', hint: 'Owned for a while; no receipt expected.' },
  { id: 'gift', label: 'Gift', hint: '' },
  { id: 'yardSale', label: 'Yard sale or thrift', hint: '' },
  { id: 'handmade', label: 'Handmade', hint: '' },
];

type CostChoice = 'unknown' | 'zero' | 'paid';

/**
 * Manual cataloging, outside the receipt flow (R03, R04, R05, R07):
 * find the item by photo or name, or create it with a photo and a few tags;
 * then record how many, where they are and where they came from.
 *
 * Opened from a tote or staging area, the place is fixed. Opened from Find or
 * an item page (Amanda, Dec 15), she chooses the tote or staging area, or
 * makes a new one, on the last step. The choice stays for the next piece.
 * With `product`, it starts at the count for that item.
 */
export function AddItemSheet({ locationId, product, onClose }: { locationId?: string; product?: Product; onClose: () => void }) {
  const { db, products, locationById } = useInventory();
  const actor = useActor();
  const { queue } = useUploads();
  const fixed = !!locationId;
  const [where, setWhere] = useState(locationId ?? '');
  const here = where ? locationById.get(where) : undefined;

  const [step, setStep] = useState<Step>(product ? 'qty' : 'pick');
  const [search, setSearch] = useState('');
  const [existing, setExisting] = useState<Product | null>(product ?? null);
  const [draft, setDraft] = useState<ProductDraft>(EMPTY_DRAFT);
  const [photo, setPhoto] = useState<{ img: ProcessedImage; url: string | null } | null>(null);
  const [qty, setQty] = useState(1);
  const [status, setStatus] = useState<Status>('available');
  const [source, setSource] = useState<AcquisitionSource>('unknown');
  const [cost, setCost] = useState<CostChoice>('unknown');
  const [paid, setPaid] = useState('');
  const [acquiredOn, setAcquiredOn] = useState('');
  const [valueKind, setValueKind] = useState<'unknown' | 'estimate'>('unknown');
  const [estimate, setEstimate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => p.status !== 'retired' && (!q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 60);
  }, [products, search]);

  const isArrangement = existing ? existing.kind === 'arrangement' : draft.categoryId === 'finished-arrangements';
  const unique = existing ? existing.tracking === 'unique' : isArrangement;

  function reset() {
    setStep('pick');
    setSearch('');
    setExisting(null);
    setDraft(EMPTY_DRAFT);
    if (photo?.url) URL.revokeObjectURL(photo.url);
    setPhoto(null);
    setQty(1);
    setStatus('available');
    setSource('unknown');
    setCost('unknown');
    setPaid('');
    setAcquiredOn('');
    setValueKind('unknown');
    setEstimate('');
    setError(null);
  }

  async function save() {
    if (!db || !actor) return;
    setBusy(true);
    setError(null);
    try {
      if (!where) throw new Error('Choose where the pieces are: a tote or staging area.');
      let productId = existing?.id;
      if (!productId) {
        if (!draft.name.trim()) throw new Error('Give it a name.');
        productId = await createProduct(db, { ...draft, tracking: isArrangement ? 'unique' : 'counted' }, newOpId());
        if (isArrangement) {
          const cents = valueKind === 'estimate' ? Math.round(Number.parseFloat(estimate) * 100) : null;
          await updateProduct(db, productId, {
            value: valueKind === 'estimate' && Number.isFinite(cents) ? { cents, basis: 'estimate' } : { cents: null, basis: 'unknown' },
          });
        }
        if (photo && queue) await queue.enqueue({ kind: 'product', docId: productId }, photo.img, 'replace');
      }
      // Cost is optional (Amanda, Dec 15): a blank price is recorded as unknown, never $0.
      const paidText = paid.trim();
      const costState: CostChoice = cost === 'paid' && !paidText ? 'unknown' : cost;
      const unitCents = costState === 'paid' ? Math.round(Number.parseFloat(paidText) * 100) : undefined;
      if (costState === 'paid' && !(Number.isFinite(unitCents) && unitCents! >= 0)) throw new Error('That price doesn’t look right. Fix it, or leave it blank.');
      const acquisition: AcquisitionInput = {
        source,
        cost: costState === 'paid' ? { state: 'documented', unitCents } : { state: costState },
        acquiredOn: acquiredOn || null,
      };
      await addStock(db, actor, { productId, locationId: where, qty: unique ? 1 : qty, status, acquisition });
      await noteToteChange(db, where, { added: true });
      const n = unique ? 1 : qty;
      const name = existing?.name ?? draft.name.trim();
      if (product) {
        onClose();
        return;
      }
      setSaved(`${n} × ${name} recorded${!fixed && here ? ` in ${locationName(here)}` : ''}.`);
      reset();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const title = fixed && here ? `Add to ${locationName(here)}` : product ? `Add pieces` : 'Add item';
  const footer =
    step === 'pick' ? (
      <>
        <button className="btn btn--quiet" onClick={onClose}>
          Done
        </button>
        <button className="btn" onClick={() => setStep('new')}>
          New item
        </button>
      </>
    ) : step === 'new' ? (
      <>
        <button className="btn btn--quiet" onClick={() => setStep('pick')}>
          Back
        </button>
        <button className="btn" disabled={!draft.name.trim()} onClick={() => setStep('qty')}>
          Next
        </button>
      </>
    ) : (
      <>
        <button className="btn btn--quiet" onClick={() => (product ? onClose() : setStep(existing ? 'pick' : 'new'))}>
          {product ? 'Cancel' : 'Back'}
        </button>
        <button className="btn" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : `Record ${unique ? 1 : qty}`}
        </button>
      </>
    );

  return (
    <Sheet title={title} open onClose={onClose} footer={footer}>
      {saved && step === 'pick' && (
        <p className="notice notice--sage" role="status" style={{ margin: 0 }}>
          {saved} Add the next piece, or tap Done.
        </p>
      )}

      {step === 'pick' && (
        <>
          <Field label="Find an item you’ve already cataloged">
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or notes" autoFocus />
          </Field>
          {matches.length ? (
            <div className="grid-cards grid-cards--small">
              {matches.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="card card--button"
                  onClick={() => {
                    setExisting(p);
                    setStep('qty');
                  }}
                >
                  <StoredImage path={p.photo?.thumb} alt="" />
                  <span className="card__title">{p.name}</span>
                  <span className="card__meta">{p.ownedQty} owned</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="muted">{products.length ? 'No match. Use “New item”.' : 'Nothing cataloged yet. Start with “New item”.'}</p>
          )}
        </>
      )}

      {step === 'new' && (
        <>
          <p className="step-label">Step 1 of 2 · The item</p>
          {photo?.url ? (
            <img className="hero-photo" src={photo.url} alt="New item" />
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              One reference photo per item. Identical pieces share it.
            </p>
          )}
          <CaptureButton
            label={photo ? 'Retake photo' : 'Take photo'}
            onCaptured={(img) => {
              if (photo?.url) URL.revokeObjectURL(photo.url);
              setPhoto({ img, url: img.preview ? URL.createObjectURL(img.preview) : null });
            }}
          />
          <ProductFields draft={draft} onChange={setDraft} followSuggestion />
        </>
      )}

      {step === 'qty' && (
        <>
          {!existing && <p className="step-label">Step 2 of 2 · How many, where they are and where from</p>}
          <p style={{ margin: 0 }}>
            <strong>{existing?.name ?? draft.name}</strong>
            {existing && <span className="muted"> · {existing.ownedQty} already owned</span>}
          </p>
          {!fixed && (
            <Field label="Where they are" hint={where ? undefined : 'A tote or staging area. You can make a new one here.'}>
              <LocationSelect value={where} onChange={setWhere} allowCreate />
            </Field>
          )}
          {!unique && (
            <Field label={fixed ? 'How many here' : 'How many'} hint="Count usable pieces: two 50-packs are 100 ornaments; an intact bouquet is 1.">
              <QtyStepper value={qty} onChange={setQty} />
            </Field>
          )}
          <fieldset className="chips">
            <legend>Status</legend>
            <div className="chips__list">
              {STATUSES.map((s) => (
                <button key={s} type="button" className={`chip ${status === s ? 'chip--on' : ''}`} aria-pressed={status === s} onClick={() => setStatus(s)}>
                  {STATUS_LABELS[s]}
                </button>
              ))}
            </div>
          </fieldset>
          <Field label="Where they came from" hint={SOURCES.find((s) => s.id === source)?.hint}>
            <select value={source} onChange={(e) => setSource(e.target.value as AcquisitionSource)}>
              {SOURCES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </Field>
          <fieldset className="chips">
            <legend>
              Cost <span className="muted">(optional)</span>
            </legend>
            <div className="chips__list">
              {(['unknown', 'zero', 'paid'] as CostChoice[]).map((c) => (
                <button key={c} type="button" className={`chip ${cost === c ? 'chip--on' : ''}`} aria-pressed={cost === c} onClick={() => setCost(c)}>
                  {{ unknown: 'Unknown', zero: 'No cost', paid: 'Price paid' }[c]}
                </button>
              ))}
            </div>
          </fieldset>
          {cost === 'paid' && (
            <Field label="Price paid per piece ($)" hint="Leave blank if you don’t know it. It stays unknown, not $0.">
              <input type="number" inputMode="decimal" step="0.01" min="0" value={paid} onChange={(e) => setPaid(e.target.value)} />
            </Field>
          )}
          <Field label="Date acquired (optional)">
            <input type="date" value={acquiredOn} onChange={(e) => setAcquiredOn(e.target.value)} />
          </Field>
          {!existing && isArrangement && (
            <>
              <fieldset className="chips">
                <legend>Value</legend>
                <div className="chips__list">
                  <button type="button" className={`chip ${valueKind === 'unknown' ? 'chip--on' : ''}`} onClick={() => setValueKind('unknown')}>
                    Unknown
                  </button>
                  <button type="button" className={`chip ${valueKind === 'estimate' ? 'chip--on' : ''}`} onClick={() => setValueKind('estimate')}>
                    Estimate
                  </button>
                </div>
              </fieldset>
              {valueKind === 'estimate' && (
                <Field label="Estimated value ($)">
                  <input type="number" inputMode="decimal" step="0.01" min="0" value={estimate} onChange={(e) => setEstimate(e.target.value)} />
                </Field>
              )}
            </>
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
