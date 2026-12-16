import { useMemo } from 'react';
import { useInventory } from '../../data/InventoryProvider';
import { locationName, placePath, type Product } from '../../data/model';
import {
  CATEGORIES,
  COLOR_FAMILIES,
  FULLNESS_LABELS,
  ID,
  fieldsFor,
  optionsFor,
  type Attrs,
  type FieldDef,
} from '../../domain/classification';
import {
  colorSet,
  facetCounts,
  inFullnessRange,
  NO_FILTERS,
  tapFullness,
  type Facet,
  type Filters,
  type SearchContext,
} from '../../domain/search';
import type { Term, Vocab } from '../../domain/vocab';
import { Sheet } from '../../ui/Sheet';

/** Choice fields worth filtering on, for the categories chosen (conditional fields included). */
export function filterFields(categoryIds: string[]): { field: FieldDef; categories: string[] }[] {
  const out = new Map<string, { field: FieldDef; categories: string[] }>();
  const triggers: Attrs[] = [
    {},
    { pieceType: [ID.greenery], lighting: ID.preLit, ornamentType: ID.ball },
    { accessoryType: ID.treeTopper },
    { accessoryType: ID.ribbon },
  ];
  // With no category chosen, only the shared Characteristics (one identity everywhere, answer 2).
  const cats = categoryIds.length ? categoryIds : [];
  for (const c of cats) {
    for (const attrs of triggers) {
      for (const f of fieldsFor(c, attrs)) {
        if (f.kind !== 'one' && f.kind !== 'many') continue;
        const cur = out.get(f.key) ?? { field: f, categories: [] };
        if (!cur.categories.includes(c)) cur.categories.push(c);
        out.set(f.key, cur);
      }
    }
  }
  if (!cats.length) {
    const f = fieldsFor('florals').find((x) => x.key === 'characteristics')!;
    out.set(f.key, { field: f, categories: CATEGORIES.map((c) => c.id) });
  }
  return [...out.values()];
}

function fieldOptions(vocab: Vocab, field: FieldDef, categories: string[]): Term[] {
  const list = (field.list ? vocab[field.list] : []) as Term[];
  const seen = new Set<string>();
  const out: Term[] = [];
  for (const c of categories) for (const t of optionsFor(field, c, list)) if (!seen.has(t.id)) (seen.add(t.id), out.push(t));
  return list.filter((t) => seen.has(t.id)); // list order
}

/**
 * Filters with live counts. Colors: any chosen shade or family matches.
 * Everything else must all match; several choices within one group match any.
 * Options with no results given the other filters are dimmed.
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
  const { vocab } = useInventory();
  const options = useFacetOptions();
  const toggleIn = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const simple = (facet: 'categories' | 'seasons' | 'holidays' | 'packingGroups' | 'locations', label: string) => {
    const counts = facetCounts(products, filters, ctx, facet);
    const opts = options[facet].filter((o) => counts.has(o.id) || filters[facet].includes(o.id));
    if (!opts.length) return null;
    return (
      <fieldset className="chips" key={facet}>
        <legend>{label}</legend>
        <div className="chips__list">
          {opts.map((o) => (
            <Chip
              key={o.id}
              on={filters[facet].includes(o.id)}
              n={counts.get(o.id) ?? 0}
              label={o.name}
              onClick={() => onChange({ ...filters, [facet]: toggleIn(filters[facet], o.id) })}
            />
          ))}
        </div>
      </fieldset>
    );
  };

  // Colors: per-shade counts, and per-family counts with each item counted once.
  const colorCounts = facetCounts(products, filters, ctx, 'colors');
  const familyCounts = useMemo(() => {
    const m = new Map<string, number>();
    const pool = products.filter((p) => facetCounts([p], filters, ctx, 'colors').size > 0);
    for (const fam of COLOR_FAMILIES) {
      const members = colorSet({ colors: [], colorFamilies: [fam.id] }, vocab.colors);
      m.set(fam.id, pool.filter((p) => p.colors.some((c) => members.has(c))).length);
    }
    return m;
  }, [products, filters, ctx, vocab.colors]);

  const fullnessCounts = facetCounts(products, filters, ctx, 'fullness');
  const seasonChosen = filters.seasons.some((s) => s !== ID.allSeasons);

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
            ['draftsOnly', 'Drafts only'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={`chip ${filters[k] ? 'chip--on' : ''}`}
            aria-pressed={filters[k]}
            onClick={() => onChange({ ...filters, [k]: !filters[k] })}
          >
            {label}
          </button>
        ))}
      </div>

      {simple('categories', 'Category')}

      <fieldset className="chips">
        <legend>Colors</legend>
        <p className="muted filter-hint">Any chosen color matches. “All Blues” includes every blue, even ones added later.</p>
        {COLOR_FAMILIES.map((fam) => {
          const shades = vocab.colors.filter((c) => (c.families ?? []).includes(fam.id) && (c.active || filters.colors.includes(c.id)));
          const famOn = filters.colorFamilies.includes(fam.id);
          const picked = shades.filter((c) => filters.colors.includes(c.id)).length;
          return (
            <details key={fam.id} className="color-filter" open={famOn || picked > 0}>
              <summary>
                {fam.name}
                {(famOn || picked > 0) && <span className="color-filter__on">{famOn ? fam.all : `${picked} chosen`}</span>}
              </summary>
              <div className="chips__list">
                <Chip
                  on={famOn}
                  n={familyCounts.get(fam.id) ?? 0}
                  label={fam.all}
                  onClick={() => onChange({ ...filters, colorFamilies: toggleIn(filters.colorFamilies, fam.id) })}
                />
                {shades.map((c) => (
                  <Chip
                    key={c.id}
                    on={filters.colors.includes(c.id)}
                    n={colorCounts.get(c.id) ?? 0}
                    label={c.name}
                    onClick={() => onChange({ ...filters, colors: toggleIn(filters.colors, c.id) })}
                  />
                ))}
              </div>
            </details>
          );
        })}
      </fieldset>

      {simple('seasons', 'Season')}
      {seasonChosen && (
        <label className="check filter-check">
          <input
            type="checkbox"
            checked={filters.excludeAllSeasons}
            onChange={(e) => onChange({ ...filters, excludeAllSeasons: e.target.checked })}
          />{' '}
          Leave out All Seasons items
        </label>
      )}
      {simple('holidays', 'Holiday')}

      {filterFields(filters.categories).map(({ field, categories }) => {
        const facet: Facet = `attr:${field.key}`;
        const counts = facetCounts(products, filters, ctx, facet);
        const chosen = filters.attrs[field.key] ?? [];
        const opts = fieldOptions(vocab, field, categories).filter((o) => counts.has(o.id) || chosen.includes(o.id));
        if (!opts.length) return null;
        return (
          <fieldset className="chips" key={field.key}>
            <legend>{field.label}</legend>
            <div className="chips__list">
              {opts.map((o) => (
                <Chip
                  key={o.id}
                  on={chosen.includes(o.id)}
                  n={counts.get(o.id) ?? 0}
                  label={o.name}
                  onClick={() => {
                    const next = toggleIn(chosen, o.id);
                    const attrs = { ...filters.attrs };
                    if (next.length) attrs[field.key] = next;
                    else delete attrs[field.key];
                    onChange({ ...filters, attrs });
                  }}
                />
              ))}
            </div>
          </fieldset>
        );
      })}

      {(fullnessCounts.size > 0 || filters.fullness.length > 0) && (
        <fieldset className="chips">
          <legend>Fullness</legend>
          <p className="muted filter-hint">Tap one rating, or two to cover the range between them. Unrated items don’t match.</p>
          <div className="chips__list">
            {FULLNESS_LABELS.map((label, i) => {
              const n = i + 1;
              const on = inFullnessRange(filters.fullness, n);
              return (
                <Chip
                  key={n}
                  on={on}
                  n={fullnessCounts.get(String(n)) ?? 0}
                  label={`${n} · ${label}`}
                  onClick={() => onChange({ ...filters, fullness: tapFullness(filters.fullness, n) })}
                />
              );
            })}
          </div>
        </fieldset>
      )}

      {simple('packingGroups', 'Packing group')}
      {simple('locations', 'Where')}
    </Sheet>
  );
}

function Chip({ on, n, label, onClick }: { on: boolean; n: number; label: string; onClick: () => void }) {
  return (
    <button type="button" className={`chip ${on ? 'chip--on' : ''} ${!n && !on ? 'chip--dim' : ''}`} aria-pressed={on} onClick={onClick}>
      {label} <span className="chip__count">{n}</span>
    </button>
  );
}

/** Display names for the simple facets, in list order. */
export function useFacetOptions(): Record<
  'categories' | 'seasons' | 'holidays' | 'packingGroups' | 'locations',
  { id: string; name: string }[]
> {
  const { vocab, locations, places, placeById } = useInventory();
  const terms = (l: { id: string; name: string }[]) => l.map(({ id, name }) => ({ id, name }));
  const live = locations.filter((l) => l.status === 'active');
  return {
    categories: CATEGORIES.map(({ id, name }) => ({ id, name })),
    seasons: terms(vocab.seasons),
    holidays: terms(vocab.holidays),
    packingGroups: terms(vocab.packingGroups),
    locations: [
      ...places.map((p) => ({ id: p.id, name: placePath(placeById, p.id) })),
      ...live.filter((l) => l.kind === 'staging').map((l) => ({ id: l.id, name: locationName(l) })),
      ...live
        .filter((l) => l.kind === 'tote')
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((l) => ({ id: l.id, name: `Tote ${l.code}` })),
      ...live
        .filter((l) => l.kind === 'arrangement')
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((l) => ({ id: l.id, name: locationName(l) })),
    ],
  };
}

/** Every active filter as a removable chip. */
export function useActiveChips(filters: Filters): { key: string; label: string; without: Filters }[] {
  const { vocab } = useInventory();
  const options = useFacetOptions();
  const out: { key: string; label: string; without: Filters }[] = [];
  const nameIn = (list: { id: string; name: string }[], id: string) => list.find((o) => o.id === id)?.name ?? id;
  for (const facet of ['categories', 'seasons', 'holidays', 'packingGroups', 'locations'] as const) {
    for (const id of filters[facet])
      out.push({
        key: facet + id,
        label: nameIn(options[facet], id),
        without: { ...filters, [facet]: filters[facet].filter((x) => x !== id) },
      });
  }
  for (const id of filters.colorFamilies)
    out.push({
      key: 'cf' + id,
      label: COLOR_FAMILIES.find((f) => f.id === id)?.all ?? id,
      without: { ...filters, colorFamilies: filters.colorFamilies.filter((x) => x !== id) },
    });
  for (const id of filters.colors)
    out.push({ key: 'c' + id, label: nameIn(vocab.colors, id), without: { ...filters, colors: filters.colors.filter((x) => x !== id) } });
  for (const [key, ids] of Object.entries(filters.attrs)) {
    const field = filterFields(CATEGORIES.map((c) => c.id)).find((x) => x.field.key === key)?.field;
    const list = (field?.list ? vocab[field.list] : []) as Term[];
    for (const id of ids) {
      const rest = ids.filter((x) => x !== id);
      const attrs = { ...filters.attrs };
      if (rest.length) attrs[key] = rest;
      else delete attrs[key];
      out.push({ key: `a${key}${id}`, label: `${field?.label ?? key}: ${nameIn(list, id)}`, without: { ...filters, attrs } });
    }
  }
  if (filters.fullness.length)
    out.push({
      key: 'full',
      label: `Fullness ${filters.fullness.length > 1 ? `${Math.min(...filters.fullness)}–${Math.max(...filters.fullness)}` : filters.fullness[0]}`,
      without: { ...filters, fullness: [] },
    });
  if (filters.excludeAllSeasons) out.push({ key: 'xas', label: 'Without All Seasons', without: { ...filters, excludeAllSeasons: false } });
  if (filters.availableOnly) out.push({ key: 'avail', label: 'Available now', without: { ...filters, availableOnly: false } });
  if (filters.draftsOnly) out.push({ key: 'draft', label: 'Drafts', without: { ...filters, draftsOnly: false } });
  return out;
}
