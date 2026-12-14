import { useMemo, useState } from 'react';
import { useInventory } from '../data/InventoryProvider';
import type { Product } from '../data/model';
import { StoredImage } from '../media/StoredImage';
import { Field } from './controls';

/** R04: find an existing item by photo or name. */
export function ProductPicker({ initial = '', onPick, label = 'Find the item' }: { initial?: string; onPick: (p: Product) => void; label?: string }) {
  const { products } = useInventory();
  const [q, setQ] = useState(initial);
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
      <Field label={label}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or notes" />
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
        <p className="muted">No match.</p>
      )}
    </>
  );
}
