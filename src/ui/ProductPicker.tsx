import { useMemo, useState } from 'react';
import { useInventory } from '../data/InventoryProvider';
import type { Product } from '../data/model';
import { StoredImage } from '../media/StoredImage';
import { Field } from './controls';

/**
 * R04: find an existing item by photo or name. The search starts empty
 * (Amanda, Dec 15): a receipt's printed description is often just a
 * department ("Christmas") and would only get in the way.
 */
export function ProductPicker({
  onPick,
  label = 'Find the item',
  suggested = [],
  suggestedLabel,
}: {
  onPick: (p: Product) => void;
  label?: string;
  /** Shown above the search, e.g. what this store's item number was recorded as before. */
  suggested?: Product[];
  suggestedLabel?: string;
}) {
  const { products } = useInventory();
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const score = (p: Product) => {
      const hay = `${p.name} ${p.description}`.toLowerCase();
      return words.filter((w) => hay.includes(w)).length;
    };
    return products
      .filter((p) => p.status !== 'retired')
      .map((p) => ({ p, s: words.length ? score(p) : 1 }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.p.name.localeCompare(b.p.name))
      .slice(0, 48)
      .map((x) => x.p);
  }, [products, q]);
  return (
    <>
      {suggested.length > 0 && <ProductStrip label={suggestedLabel ?? 'Likely'} products={suggested} onPick={onPick} />}
      <Field label={label}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name or a word from the notes" />
      </Field>
      {list.length ? (
        <div className="grid-cards grid-cards--small">
          {list.map((p) => (
            <button key={p.id} type="button" className="card card--button" onClick={() => onPick(p)}>
              <StoredImage path={p.photo?.thumb} alt="" />
              <span className="card__title">{p.name}</span>
              <span className="card__meta">{p.ownedQty} owned</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">{products.length ? 'No match.' : 'Nothing in inventory yet.'}</p>
      )}
    </>
  );
}

/** A compact, inline row of existing items to tap (suggestions never block or decide). */
export function ProductStrip({ label, products, onPick, action = 'Use' }: { label: string; products: Product[]; onPick: (p: Product) => void; action?: string }) {
  if (!products.length) return null;
  return (
    <div className="suggest">
      <span className="suggest__label">{label}</span>
      <div className="suggest__row">
        {products.map((p) => (
          <button key={p.id} type="button" className="suggest__item" onClick={() => onPick(p)} aria-label={`${action} ${p.name}`}>
            <StoredImage path={p.photo?.thumb} alt="" />
            <span className="suggest__name">{p.name}</span>
            <span className="suggest__meta">{p.ownedQty} owned</span>
          </button>
        ))}
      </div>
    </div>
  );
}
