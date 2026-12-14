import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { missingForComplete, termName } from '../data/model';
import { StoredImage } from '../media/StoredImage';
import { Empty } from '../ui/controls';

/**
 * Interim "Find": every item with a simple text filter that also matches tag
 * names. Grouped search with season/color/type filters arrives in M5.
 */
export function Items() {
  const { ready, products, vocab } = useInventory();
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return products
      .filter((p) => p.status !== 'retired')
      .filter((p) => {
        if (!needle) return true;
        const words = [
          p.name,
          p.description,
          ...p.colors.map((i) => termName(vocab, 'colors', i)),
          ...p.typeIds.map((i) => termName(vocab, 'types', i)),
          ...p.seasons.map((i) => termName(vocab, 'seasons', i)),
          ...p.holidays.map((i) => termName(vocab, 'holidays', i)),
        ]
          .join(' ')
          .toLowerCase();
        return needle.split(/\s+/).every((w) => words.includes(w));
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [products, vocab, q]);

  return (
    <section>
      <h1>Find</h1>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Try “gold fall” or “sunflower”" aria-label="Search items" />
      <p className="muted">Full search with season, color and type filters is coming next. This list matches names and tags.</p>
      {!ready ? (
        <p className="muted">Loading…</p>
      ) : list.length ? (
        <div className="grid-cards">
          {list.map((p) => (
            <Link key={p.id} className="card" to={`/items/${p.id}`}>
              <StoredImage path={p.photo?.thumb} alt="" />
              <span className="card__title">{p.name}</span>
              <span className="card__meta">
                {p.ownedQty} owned · {p.availableQty} available
              </span>
              {missingForComplete(p).length > 0 && (
                <span>
                  <span className="tag tag--draft">Draft</span>
                </span>
              )}
            </Link>
          ))}
        </div>
      ) : (
        <Empty>{q ? 'Nothing matches.' : 'Nothing cataloged yet. Open a tote and add items.'}</Empty>
      )}
    </section>
  );
}
