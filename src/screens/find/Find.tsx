import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInventory } from '../../data/InventoryProvider';
import { locationName, missingForComplete, placePath, termName, type HoldingRow, type Product } from '../../data/model';
import {
  activeFilterCount,
  FACETS,
  filterProducts,
  filtersToParams,
  groupProducts,
  paramsToFilters,
  type Filters,
  type SearchContext,
} from '../../domain/search';
import { StoredImage } from '../../media/StoredImage';
import { Empty } from '../../ui/controls';
import { PageHeader } from '../../ui/PageHeader';
import { FACET_LABEL, FilterSheet, useFacetOptions } from './FilterSheet';
import { ItemLocations } from './ItemLocations';

type View = 'groups' | 'photos';

/** Amanda's preferred Find view, remembered on this device. */
const VIEW_KEY = 'aa-find-view';
function storedView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'photos' ? 'photos' : 'groups';
  } catch {
    return 'groups';
  }
}
function rememberView(v: View) {
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    /* storage unavailable */
  }
}

/** R12, R14–R16: search and browse the whole collection. */
export function Find() {
  const inv = useInventory();
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => paramsToFilters(params), [params]);
  const [preferred, setPreferred] = useState<View>(storedView);
  const view: View = (params.get('view') as View | null) ?? preferred;
  const [sheet, setSheet] = useState(false);
  const options = useFacetOptions();

  const setFilters = (f: Filters, v: View = view) => {
    const p = filtersToParams(f);
    if (v !== preferred) p.set('view', v);
    setParams(p, { replace: true });
  };
  const setView = (v: View) => {
    rememberView(v);
    setPreferred(v);
    const p = filtersToParams(filters);
    setParams(p, { replace: true });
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
  const groups = useMemo(() => (view === 'groups' ? groupProducts(results, filters, inv.vocab) : []), [results, filters, inv.vocab, view]);
  const pieces = results.reduce((n, p) => n + p.ownedQty, 0);
  const n = activeFilterCount({ ...filters, text: '' });

  // Totes and reserve containers whose number, label or notes match the words typed.
  const words = filters.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const toteHits = words.length
    ? inv.locations.filter((l) => l.status === 'active' && l.kind !== 'client' && words.every((w) => `${l.kind === 'tote' ? `tote ${l.code}` : ''} ${l.label} ${l.description}`.toLowerCase().includes(w)))
    : [];
  const reserveHits = words.length ? inv.reserves.filter((r) => words.every((w) => `${r.name} ${r.notes} reserve`.toLowerCase().includes(w))) : [];

  const highlight = new Set(filters.locations);
  const chipName = (facet: (typeof FACETS)[number], id: string) => options[facet].find((o) => o.id === id)?.name ?? id;

  return (
    <section>
      <PageHeader title="Find" />
      <div className="find-bar">
        <input
          type="search"
          value={filters.text}
          onChange={(e) => setFilters({ ...filters, text: e.target.value })}
          placeholder="Search everything"
          aria-label="Search the collection"
        />
        <button className={`btn ${n ? '' : 'btn--quiet'}`} onClick={() => setSheet(true)}>
          Filters{n ? ` · ${n}` : ''}
        </button>
      </div>

      {n > 0 && (
        <div className="chips__list active-filters" aria-label="Active filters">
          {FACETS.flatMap((facet) =>
            filters[facet].map((id) => (
              <button key={facet + id} className="chip chip--on" onClick={() => setFilters({ ...filters, [facet]: filters[facet].filter((x) => x !== id) })} aria-label={`Remove ${FACET_LABEL[facet]} ${chipName(facet, id)}`}>
                {chipName(facet, id)} ×
              </button>
            )),
          )}
          {filters.availableOnly && (
            <button className="chip chip--on" onClick={() => setFilters({ ...filters, availableOnly: false })}>
              Available now ×
            </button>
          )}
          {filters.arrangementsOnly && (
            <button className="chip chip--on" onClick={() => setFilters({ ...filters, arrangementsOnly: false })}>
              Arrangements ×
            </button>
          )}
          {filters.draftsOnly && (
            <button className="chip chip--on" onClick={() => setFilters({ ...filters, draftsOnly: false })}>
              Drafts ×
            </button>
          )}
        </div>
      )}

      <div className="find-meta">
        <span className="muted" role="status">
          {inv.ready ? `${results.length} item${results.length === 1 ? '' : 's'} · ${pieces} piece${pieces === 1 ? '' : 's'} owned` : 'Loading…'}
        </span>
        <div className="view-by">
          <span id="view-by-label">View by</span>
          <div className="seg" role="radiogroup" aria-labelledby="view-by-label">
            {(['groups', 'photos'] as View[]).map((v) => (
              <button key={v} role="radio" aria-checked={view === v} className={view === v ? 'seg--on' : ''} onClick={() => setView(v)}>
                {v === 'groups' ? 'Groups' : 'Photos'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {(toteHits.length > 0 || reserveHits.length > 0) && (
        <div className="hits">
          {toteHits.map((l) => (
            <Link key={l.id} className="chip" to={l.kind === 'tote' ? `/totes/${l.code}` : `/staging/${l.id}`}>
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
        <Empty>{inv.products.length ? 'Nothing matches. Try removing a filter.' : 'Nothing cataloged yet. Open a tote and add items.'}</Empty>
      ) : view === 'photos' ? (
        <div className="grid-cards">
          {results
            .slice()
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((p) => (
              <ItemCard key={p.id} p={p} holdings={holdingsByProduct.get(p.id) ?? []} highlight={highlight} />
            ))}
        </div>
      ) : (
        groups.map((g) => {
          const pg = inv.vocab.packingGroups.find((x) => x.id === g.packingGroupId);
          return (
            <details key={g.packingGroupId ?? 'none'} className="pack" open>
              <summary>
                <span className="pack__name">{pg?.name ?? 'No packing group'}</span>
                <span className="pack__meta">
                  {g.count} item{g.count === 1 ? '' : 's'}
                  {pg?.retrieve ? ` · out: ${pg.retrieve}` : ''}
                  {pg?.return ? ` · back: ${pg.return}` : ''}
                </span>
              </summary>
              {g.colors.flatMap((c) =>
                c.types.map((t) => (
                  <div key={`${c.colorId ?? 'none'}-${t.typeId ?? 'none'}`} className="type-group">
                    <p className="sub-group">
                      <strong>{c.colorId ? termName(inv.vocab, 'colors', c.colorId) : 'No color'}</strong>
                      {' · '}
                      {t.typeId ? termName(inv.vocab, 'types', t.typeId) : 'Other'}
                    </p>
                    <ul className="rows">
                      {t.items.map(({ product: p, alsoUnder }) => (
                        <li key={p.id} className="row row--find">
                          <Link to={`/items/${p.id}`} tabIndex={-1} aria-hidden="true">
                            <StoredImage path={p.photo?.thumb} alt="" />
                          </Link>
                          <div className="row__main">
                            <Link className="row__title" to={`/items/${p.id}`}>
                              {p.name}
                            </Link>
                            <div className="card__meta">
                              {p.ownedQty} owned · {p.availableQty} available
                              {alsoUnder.length > 0 && ` · also under ${alsoUnder.map((x) => termName(inv.vocab, 'colors', x)).join(', ')}`}
                            </div>
                            <ItemLocations holdings={holdingsByProduct.get(p.id) ?? []} highlight={highlight} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )),
              )}
            </details>
          );
        })
      )}

      {sheet && (
        <FilterSheet filters={filters} onChange={(f) => setFilters(f)} products={inv.products} ctx={ctx} resultCount={results.length} onClose={() => setSheet(false)} />
      )}
    </section>
  );
}

function ItemCard({ p, holdings, highlight }: { p: Product; holdings: HoldingRow[]; highlight: Set<string> }) {
  return (
    <div className="card">
      <Link to={`/items/${p.id}`} className="card__photo-link" aria-label={p.name}>
        <StoredImage path={p.photo?.thumb} alt="" />
      </Link>
      <Link to={`/items/${p.id}`} className="card__title" style={{ textDecoration: 'none', color: 'inherit' }}>
        {p.name}
      </Link>
      <span className="card__meta">
        {p.ownedQty} owned · {p.availableQty} available
      </span>
      <div>
        <ItemLocations holdings={holdings} highlight={highlight} />
      </div>
    </div>
  );
}
