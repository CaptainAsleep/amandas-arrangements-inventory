import { useInventory } from '../../data/InventoryProvider';
import { locationName, placePath } from '../../data/model';
import { facetCounts, NO_FILTERS, type Facet, type Filters, type SearchContext } from '../../domain/search';
import type { Product } from '../../data/model';
import { Sheet } from '../../ui/Sheet';

export const FACET_LABEL: Record<Facet, string> = {
  packingGroups: 'Packing group',
  seasons: 'Season',
  holidays: 'Holiday',
  colors: 'Color',
  types: 'Type',
  categories: 'Category',
  designRoles: 'Design role',
  characteristics: 'Characteristic',
  locations: 'Where',
};

const ORDER: Facet[] = ['colors', 'seasons', 'holidays', 'types', 'packingGroups', 'locations', 'designRoles', 'characteristics', 'categories'];

/**
 * Filters with live counts. Within a group any choice matches; across groups
 * all must match. Options with no results given the other filters are dimmed.
 */
export function FilterSheet({
  filters,
  onChange,
  products,
  ctx,
  onClose,
  resultCount,
}: {
  filters: Filters;
  onChange: (f: Filters) => void;
  products: Product[];
  ctx: SearchContext;
  onClose: () => void;
  resultCount: number;
}) {
  const options = useFacetOptions();
  const toggle = (facet: Facet, id: string) => {
    const cur = filters[facet];
    onChange({ ...filters, [facet]: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] });
  };
  return (
    <Sheet
      title="Filters"
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={() => onChange({ ...NO_FILTERS, text: filters.text })}>
            Clear filters
          </button>
          <button className="btn" onClick={onClose}>
            Show {resultCount} item{resultCount === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <div className="chips__list">
        {(
          [
            ['availableOnly', 'Available now'],
            ['arrangementsOnly', 'Arrangements only'],
            ['draftsOnly', 'Drafts only'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" className={`chip ${filters[k] ? 'chip--on' : ''}`} aria-pressed={filters[k]} onClick={() => onChange({ ...filters, [k]: !filters[k] })}>
            {label}
          </button>
        ))}
      </div>
      {ORDER.map((facet) => {
        const counts = facetCounts(products, filters, ctx, facet);
        const opts = options[facet].filter((o) => counts.has(o.id) || filters[facet].includes(o.id));
        if (!opts.length) return null;
        return (
          <fieldset className="chips" key={facet}>
            <legend>{FACET_LABEL[facet]}</legend>
            <div className="chips__list">
              {opts.map((o) => {
                const on = filters[facet].includes(o.id);
                const n = counts.get(o.id) ?? 0;
                return (
                  <button key={o.id} type="button" className={`chip ${on ? 'chip--on' : ''} ${!n && !on ? 'chip--dim' : ''}`} aria-pressed={on} onClick={() => toggle(facet, o.id)}>
                    {o.name} <span className="chip__count">{n}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        );
      })}
    </Sheet>
  );
}

/** Display names for every facet value, in list order. */
export function useFacetOptions(): Record<Facet, { id: string; name: string }[]> {
  const { vocab, locations, places, placeById } = useInventory();
  const terms = (l: { id: string; name: string }[]) => l.map(({ id, name }) => ({ id, name }));
  const live = locations.filter((l) => l.status === 'active');
  return {
    packingGroups: terms(vocab.packingGroups),
    seasons: terms(vocab.seasons),
    holidays: terms(vocab.holidays),
    colors: terms(vocab.colors),
    types: terms(vocab.types),
    categories: terms(vocab.categories),
    designRoles: terms(vocab.designRoles),
    characteristics: terms(vocab.characteristics),
    locations: [
      ...places.map((p) => ({ id: p.id, name: placePath(placeById, p.id) })),
      ...live.filter((l) => l.kind === 'staging').map((l) => ({ id: l.id, name: locationName(l) })),
      ...live
        .filter((l) => l.kind === 'tote')
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((l) => ({ id: l.id, name: `Tote ${l.code}` })),
    ],
  };
}
