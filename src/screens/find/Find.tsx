import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInventory } from '../../data/InventoryProvider';
import { arrangementWhere, fullnessLabel, locationLink, locationName, missingForComplete, placePath, type HoldingRow, type Product } from '../../data/model';
import { categoryName } from '../../domain/classification';
import {
  activeFilterCount,
  byCategory,
  byLocation,
  filterProducts,
  filtersToParams,
  paramsToFilters,
  type Filters,
  type SearchContext,
} from '../../domain/search';
import { StoredImage } from '../../media/StoredImage';
import { Empty } from '../../ui/controls';
import { useAuth } from '../../lib/auth';
import { AddItemSheet } from '../AddItemSheet';
import { PageHeader } from '../../ui/PageHeader';
import { FilterSheet, useActiveChips } from './FilterSheet';
import { ItemLocations } from './ItemLocations';

type View = 'items' | 'tote';

/** Amanda's preferred Find view, remembered on this device. */
const VIEW_KEY = 'aa-find-view';
function storedView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'tote' ? 'tote' : 'items';
  } catch {
    return 'items';
  }
}
function rememberView(v: View) {
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    /* storage unavailable */
  }
}

/** Coming back from an item returns to the same place in the same results (v1.1 §2). */
const SCROLL_KEY = 'aa-find-scroll';
function useScrollMemory(key: string, ready: boolean) {
  const restored = useRef(false);
  useEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    try {
      const saved = JSON.parse(sessionStorage.getItem(SCROLL_KEY) ?? 'null') as { key: string; y: number } | null;
      if (saved && saved.key === key) requestAnimationFrame(() => window.scrollTo(0, saved.y));
    } catch {
      /* nothing saved */
    }
  }, [ready, key]);
  useEffect(() => {
    let t: number | undefined;
    const save = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        try {
          sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ key, y: window.scrollY }));
        } catch {
          /* storage unavailable */
        }
      }, 120);
    };
    window.addEventListener('scroll', save, { passive: true });
    return () => {
      window.removeEventListener('scroll', save);
      window.clearTimeout(t);
    };
  }, [key]);
}

/**
 * Find (R12, R14–R16; v1.1 and Amanda's answer 3). Two views over the same
 * search and filters: Items, one card per product under its category; and
 * By Tote, where the matching pieces physically are.
 */
export function Find() {
  const inv = useInventory();
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => paramsToFilters(params), [params]);
  const [preferred, setPreferred] = useState<View>(storedView);
  const view: View = (params.get('view') as View | null) ?? preferred;
  const [sheet, setSheet] = useState(false);
  const [adding, setAdding] = useState(false);
  const { canEdit } = useAuth();
  const chips = useActiveChips(filters);

  const setFilters = (f: Filters) => {
    const p = filtersToParams(f);
    if (view !== preferred) p.set('view', view);
    setParams(p, { replace: true });
  };
  const setView = (v: View) => {
    rememberView(v);
    setPreferred(v);
    setParams(filtersToParams(filters), { replace: true });
  };

  const holdingsByProduct = useMemo(() => {
    const m = new Map<string, HoldingRow[]>();
    for (const h of inv.holdings) m.set(h.productId, [...(m.get(h.productId) ?? []), h]);
    return m;
  }, [inv.holdings]);

  const ctx: SearchContext = useMemo(
    () => ({
      vocab: inv.vocab,
      holdingsByProduct,
      locationById: inv.locationById,
      places: inv.places,
      placeById: inv.placeById,
      isDraft: (p) => missingForComplete(p).length > 0,
    }),
    [inv.vocab, holdingsByProduct, inv.locationById, inv.places, inv.placeById],
  );

  const results = useMemo(() => filterProducts(inv.products, filters, ctx), [inv.products, filters, ctx]);
  const sections = useMemo(() => (view === 'items' ? byCategory(results) : []), [results, view]);
  const places = useMemo(() => (view === 'tote' ? byLocation(results, ctx) : []), [results, ctx, view]);
  // Each product once, however many tags or places match.
  const pieces = results.reduce((n, p) => n + p.ownedQty, 0);
  const available = results.reduce((n, p) => n + p.availableQty, 0);
  const n = activeFilterCount({ ...filters, text: '' });
  useScrollMemory(`${view}?${params.toString()}`, inv.ready);

  // Totes and reserve containers whose number, label or notes match the words typed.
  const words = filters.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const toteHits = words.length
    ? inv.locations.filter(
        (l) =>
          l.status === 'active' &&
          l.kind !== 'client' &&
          words.every((w) => `${l.kind === 'tote' ? `tote ${l.code}` : ''} ${l.label} ${l.description}`.toLowerCase().includes(w)),
      )
    : [];
  const reserveHits = words.length
    ? inv.reserves.filter((r) => words.every((w) => `${r.name} ${r.notes} reserve`.toLowerCase().includes(w)))
    : [];

  const highlight = new Set(filters.locations);

  return (
    <section className="page--find">
      <PageHeader
        title="Find"
        actions={
          canEdit && (
            <button className="btn btn--small" onClick={() => setAdding(true)}>
              + Add item
            </button>
          )
        }
      />
      <div className="find-bar">
        <input
          type="search"
          value={filters.text}
          onChange={(e) => setFilters({ ...filters, text: e.target.value })}
          placeholder="Search names and notes"
          aria-label="Search names and notes"
        />
        <button className={`btn ${n ? '' : 'btn--quiet'}`} onClick={() => setSheet(true)}>
          Filters{n ? ` · ${n}` : ''}
        </button>
      </div>

      {chips.length > 0 && (
        <div className="chips__list active-filters" aria-label="Active filters">
          {chips.map((c) => (
            <button key={c.key} className="chip chip--on" onClick={() => setFilters(c.without)} aria-label={`Remove ${c.label}`}>
              {c.label} ×
            </button>
          ))}
        </div>
      )}

      <div className="find-meta">
        <span className="muted" role="status">
          {inv.ready
            ? `${results.length} item${results.length === 1 ? '' : 's'} · ${pieces} piece${pieces === 1 ? '' : 's'} owned · ${available} available`
            : 'Loading…'}
        </span>
        <div className="view-by">
          <span id="view-by-label">View</span>
          <div className="seg" role="radiogroup" aria-labelledby="view-by-label">
            {(['items', 'tote'] as View[]).map((v) => (
              <button key={v} role="radio" aria-checked={view === v} className={view === v ? 'seg--on' : ''} onClick={() => setView(v)}>
                {v === 'items' ? 'Items' : 'By Tote'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {(toteHits.length > 0 || reserveHits.length > 0) && (
        <div className="hits">
          {toteHits.map((l) => (
            <Link key={l.id} className="chip" to={locationLink(l)}>
              {locationName(l)}
              {l.kind === 'tote' && l.placeId ? ` · ${placePath(inv.placeById, l.placeId)}` : ''}
            </Link>
          ))}
          {reserveHits.map((r) => (
            <Link key={r.id} className="chip" to={`/reserve/${r.id}`}>
              Reserve: {r.name}
            </Link>
          ))}
        </div>
      )}

      {!inv.ready ? null : !results.length ? (
        <Empty>
          {inv.products.length ? 'Nothing matches. Try removing a filter.' : 'Nothing cataloged yet. Tap “+ Add item”, or open a tote and add items there.'}
        </Empty>
      ) : view === 'items' ? (
        sections.length === 1 ? (
          // One category: show its products directly.
          <>
            <p className="section-single">{sections[0]!.categoryId ? categoryName(sections[0]!.categoryId) : 'Not yet categorized'}</p>
            <ItemGrid products={sections[0]!.products} holdingsByProduct={holdingsByProduct} highlight={highlight} />
          </>
        ) : (
          sections.map((s) => (
            <details key={s.categoryId ?? 'none'} className="pack" open>
              <summary>
                <span className="pack__name">{s.categoryId ? categoryName(s.categoryId) : 'Not yet categorized'}</span>
                <span className="pack__meta">
                  {s.products.length} item{s.products.length === 1 ? '' : 's'}
                </span>
              </summary>
              <ItemGrid products={s.products} holdingsByProduct={holdingsByProduct} highlight={highlight} />
            </details>
          ))
        )
      ) : (
        places.map((s) => {
          const l = s.location;
          return (
            <details key={l?.id ?? 'none'} className="pack" open>
              <summary>
                <span className="pack__name">{l ? locationName(l) : 'Not in a tote or place yet'}</span>
                <span className="pack__meta">
                  {[
                    l?.placeId ? placePath(inv.placeById, l.placeId) : l?.kind === 'tote' ? 'No place set' : '',
                    l?.kind === 'tote' ? fullnessLabel(l.fullness, s.pieces) : '',
                    l?.kind === 'arrangement' ? `Arrangement · ${arrangementWhere(l, inv.locationById).replace(/^In /, 'in ').replace(/^On/, 'on')}` : '',
                    `${s.items.length} item${s.items.length === 1 ? '' : 's'}${l ? ` · ${s.pieces} piece${s.pieces === 1 ? '' : 's'}` : ''}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </summary>
              {l && (
                <p className="tote-link">
                  <Link to={locationLink(l)}>Open {locationName(l)}</Link>
                </p>
              )}
              <div className="grid-cards grid-cards--small">
                {s.items.map(({ product: p, qty, available: avail }) => (
                  <div key={p.id} className="card">
                    <Link to={`/items/${p.id}`} className="card__photo-link" aria-label={p.name}>
                      <StoredImage path={p.photo?.thumb} alt="" />
                    </Link>
                    <Link to={`/items/${p.id}`} className="card__title" style={{ textDecoration: 'none', color: 'inherit' }}>
                      {p.name}
                    </Link>
                    <span className="card__meta">
                      {l ? `${qty} here${avail !== qty ? ` · ${avail} available` : ''}` : 'No pieces placed'}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          );
        })
      )}

      {adding && <AddItemSheet onClose={() => setAdding(false)} />}
      {sheet && (
        <FilterSheet
          filters={filters}
          onChange={(f) => setFilters(f)}
          products={inv.products}
          ctx={ctx}
          resultCount={results.length}
          onClose={() => setSheet(false)}
        />
      )}
    </section>
  );
}

function ItemGrid({
  products,
  holdingsByProduct,
  highlight,
}: {
  products: Product[];
  holdingsByProduct: Map<string, HoldingRow[]>;
  highlight: Set<string>;
}) {
  return (
    <div className="grid-cards">
      {products.map((p) => (
        <div key={p.id} className="card">
          <Link to={`/items/${p.id}`} className="card__photo-link" aria-label={p.name}>
            <StoredImage path={p.photo?.thumb} alt="" />
          </Link>
          <Link to={`/items/${p.id}`} className="card__title" style={{ textDecoration: 'none', color: 'inherit' }}>
            {p.name}
          </Link>
          <span className="card__meta">
            {p.availableQty} available{p.ownedQty !== p.availableQty ? ` · ${p.ownedQty} owned` : ''}
          </span>
          <div>
            <ItemLocations holdings={holdingsByProduct.get(p.id) ?? []} highlight={highlight} />
          </div>
        </div>
      ))}
    </div>
  );
}
