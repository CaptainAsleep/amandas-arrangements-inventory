import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useInventory } from '../data/InventoryProvider';
import { addVocabTerm } from '../data/ops';
import {
  CATEGORIES,
  COLOR_FAMILIES,
  FULLNESS_LABELS,
  colorsInName,
  fieldByKey,
  fieldsFor,
  hiddenValues,
  idsOf,
  isBlank,
  optionsFor,
  toggleEmbellishment,
  type AttrValue,
  type Attrs,
  type FieldDef,
} from '../domain/classification';
import { suggestPackingGroup, type Term, type Vocab, type VocabListKey } from '../domain/vocab';
import { KIND_FIELDS, namedElsewhere, typedElsewhere, type Elsewhere } from '../domain/elsewhere';
import { useAuth } from '../lib/auth';
import { ChipPicker } from '../ui/ChipPicker';
import { Field } from '../ui/controls';

export interface ProductDraft {
  name: string;
  description: string;
  categoryId: string | null;
  attrs: Attrs;
  colors: string[];
  seasons: string[];
  holidays: string[];
  packingGroupId: string | null;
}

export const EMPTY_DRAFT: ProductDraft = {
  name: '',
  description: '',
  categoryId: null,
  attrs: {},
  colors: [],
  seasons: [],
  holidays: [],
  packingGroupId: null,
};

/** A field's value in words, for notices and the detail view. */
export function describeValue(vocab: Vocab, field: FieldDef, v: AttrValue | undefined): string {
  if (isBlank(v)) return '';
  if (field.kind === 'fullness') return typeof v === 'number' ? `${v} · ${FULLNESS_LABELS[v - 1] ?? ''}` : '';
  if (field.kind === 'number') return `${v} ${field.unit ?? ''}`.trim();
  if (field.kind === 'text') return String(v);
  const list = (field.list ? vocab[field.list] : []) as Term[];
  return idsOf(v)
    .map((id) => list.find((t) => t.id === id)?.name ?? id)
    .join(', ');
}

/**
 * Item details under classification v1.1. Category first: it decides which
 * fields show. Nothing is preselected or inferred, and only the name is
 * needed to save a draft.
 *
 * Packing group (Amanda's answer 1): suggested from season and holiday tags.
 * A new item follows the suggestion until Amanda picks a group herself
 * (`followSuggestion`); an item already saved is never changed automatically.
 */
export function ProductFields({
  draft,
  onChange,
  followSuggestion = false,
  afterName,
}: {
  draft: ProductDraft;
  onChange: (d: ProductDraft) => void;
  followSuggestion?: boolean;
  /** Shown right under the name: receipt reference, "you may already have this" suggestions. */
  afterName?: ReactNode;
}) {
  const { db, vocab } = useInventory();
  const { canEdit } = useAuth();
  const set = (patch: Partial<ProductDraft>) => onChange({ ...draft, ...patch });
  const add = (key: VocabListKey, scope?: { family?: string; category?: string }) =>
    canEdit && db ? (name: string) => addVocabTerm(db, vocab, key, name, scope) : undefined;
  const suggestion = suggestPackingGroup(vocab.packingGroups, { seasons: draft.seasons, holidays: draft.holidays });

  const withTags = (patch: Partial<ProductDraft>) => {
    const next = { ...draft, ...patch };
    if (followSuggestion) {
      const before = suggestPackingGroup(vocab.packingGroups, { seasons: draft.seasons, holidays: draft.holidays })?.id ?? null;
      const after = suggestPackingGroup(vocab.packingGroups, { seasons: next.seasons, holidays: next.holidays })?.id ?? null;
      if (draft.packingGroupId === null || draft.packingGroupId === before) next.packingGroupId = after;
    }
    onChange(next);
  };

  const setAttr = (key: string, value: AttrValue) => {
    const attrs = { ...draft.attrs };
    if (isBlank(value)) delete attrs[key];
    else attrs[key] = value;
    set({ attrs });
  };

  const fields = fieldsFor(draft.categoryId, draft.attrs);
  const hidden = hiddenValues(draft.categoryId, draft.attrs);

  // Something typed here that already has a home in another category (Michael, Dec 28).
  const chosenKind = fields
    .filter((f) => KIND_FIELDS.has(f.key) && f.list)
    .flatMap((f) => idsOf(draft.attrs[f.key]).map((id) => (vocab[f.list!] as Term[]).find((t) => t.id === id)?.name ?? ''))
    .map((n) => typedElsewhere(n, draft.categoryId, vocab))
    .find(Boolean);
  const away = chosenKind ?? namedElsewhere(draft.name, draft.categoryId, vocab);

  /** Moves the item there and picks its type. The same word chosen here goes, so it isn't left behind. */
  function moveTo(e: Elsewhere) {
    const same = e.name.toLowerCase();
    const attrs = Object.fromEntries(
      Object.entries(draft.attrs).filter(([k, v]) => {
        const list = fieldByKey.get(k)?.list;
        return !(KIND_FIELDS.has(k) && list && idsOf(v).some((id) => (vocab[list] as Term[]).find((t) => t.id === id)?.name.toLowerCase() === same));
      }),
    );
    if (e.type) attrs[e.type.field] = e.type.id;
    set({ categoryId: e.categoryId, attrs });
  }

  return (
    <>
      <Field label="Name">
        <input
          type="text"
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="e.g. Golden sunflower stem, large"
        />
      </Field>
      {afterName}

      <fieldset className="chips">
        <legend>Category</legend>
        <div className="chips__list" role="radiogroup" aria-label="Category">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={draft.categoryId === c.id}
              className={`chip ${draft.categoryId === c.id ? 'chip--on' : ''}`}
              onClick={() => set({ categoryId: draft.categoryId === c.id ? null : c.id })}
            >
              {c.name}
            </button>
          ))}
        </div>
      </fieldset>
      {away && <ElsewhereNote e={away} onSwitch={() => moveTo(away)} />}

      {fields.map((f) => (
        <FieldControl
          key={f.key}
          field={f}
          draft={draft}
          setAttr={setAttr}
          onMove={moveTo}
          onAdd={f.list ? add(f.list, { category: draft.categoryId ?? undefined }) : undefined}
        />
      ))}

      {hidden.length > 0 && (
        <div className="notice">
          <p style={{ margin: 0 }}>
            Kept from before, not used for {CATEGORIES.find((c) => c.id === draft.categoryId)?.name ?? 'an item with no category'}:{' '}
            {hidden
              .map((k) => {
                const f = fieldByKey.get(k);
                return f ? `${f.label}: ${describeValue(vocab, f, draft.attrs[k])}` : k;
              })
              .join(' · ')}
            . They don’t count in searches.
          </p>
          <button
            type="button"
            className="btn btn--small btn--quiet"
            style={{ marginTop: '0.5rem' }}
            onClick={() => set({ attrs: Object.fromEntries(Object.entries(draft.attrs).filter(([k]) => !hidden.includes(k))) })}
          >
            Clear them
          </button>
        </div>
      )}

      <ColorPicker value={draft.colors} onChange={(colors) => set({ colors })} name={draft.name} />
      <ChipPicker
        label="Seasons"
        options={vocab.seasons}
        value={draft.seasons}
        onChange={(seasons) => withTags({ seasons })}
        onAdd={add('seasons')}
      />
      <ChipPicker
        label="Holidays"
        options={vocab.holidays}
        value={draft.holidays}
        onChange={(holidays) => withTags({ holidays })}
        onAdd={add('holidays')}
      />
      <ChipPicker
        label="Packing group"
        single
        options={vocab.packingGroups as Term[]}
        value={draft.packingGroupId ? [draft.packingGroupId] : []}
        onChange={(v) => set({ packingGroupId: v[0] ?? null })}
        onAdd={add('packingGroups')}
        suggested={suggestion?.id ?? null}
      />
      <Field label="Notes">
        <textarea
          value={draft.description}
          onChange={(e) => set({ description: e.target.value })}
          placeholder="Searchable notes: gold trim, pairs well with…"
        />
      </Field>
    </>
  );
}

/** "Tree Topper is under Decorative Accessories." One tap switches; ignoring it changes nothing. */
function ElsewhereNote({ e, onSwitch }: { e: Elsewhere; onSwitch: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  // It can appear below the fold of the sheet while she types: bring it into view.
  // (Braces matter: some browsers return a promise here, which an effect must not return.)
  useEffect(() => {
    void box.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  return (
    <div className="notice" role="status" ref={box}>
      <p style={{ margin: 0 }}>
        {e.type ? (
          <>
            <strong>{e.name}</strong> is under {e.category}.
          </>
        ) : (
          <>
            <strong>{e.name}</strong> is its own category.
          </>
        )}
      </p>
      <button type="button" className="btn btn--small" style={{ marginTop: '0.5rem' }} onClick={onSwitch}>
        Switch to {e.category}
      </button>
    </div>
  );
}

function FieldControl({
  field,
  draft,
  setAttr,
  onAdd,
  onMove,
}: {
  field: FieldDef;
  draft: ProductDraft;
  setAttr: (key: string, v: AttrValue) => void;
  onAdd?: (name: string) => Promise<Term>;
  onMove: (e: Elsewhere) => void;
}) {
  const { vocab } = useInventory();
  const v = draft.attrs[field.key];

  if (field.kind === 'fullness') {
    return <FullnessPicker value={typeof v === 'number' ? v : null} onChange={(n) => setAttr(field.key, n)} />;
  }
  if (field.kind === 'number') {
    return (
      <Field label={`${field.label} (${field.unit}, optional)`} hint={field.hint}>
        <input
          type="number"
          inputMode="decimal"
          min="0"
          step={field.step ?? 'any'}
          value={typeof v === 'number' ? String(v) : ''}
          placeholder="Unknown"
          onChange={(e) => {
            const n = Number.parseFloat(e.target.value);
            setAttr(field.key, e.target.value.trim() === '' || !Number.isFinite(n) || n < 0 ? null : n);
          }}
        />
      </Field>
    );
  }
  if (field.kind === 'text') {
    return (
      <Field label={`${field.label} (optional)`} hint={field.hint}>
        <input type="text" value={typeof v === 'string' ? v : ''} onChange={(e) => setAttr(field.key, e.target.value)} />
      </Field>
    );
  }
  const options = optionsFor(field, draft.categoryId, (field.list ? vocab[field.list] : []) as Term[]);
  const value = idsOf(v);
  return (
    <ChipPicker
      label={field.label}
      single={field.kind === 'one'}
      options={options}
      value={value}
      onAdd={onAdd}
      note={(text) => {
        const e = KIND_FIELDS.has(field.key) ? typedElsewhere(text, draft.categoryId, vocab, options) : null;
        return e && <ElsewhereNote e={e} onSwitch={() => onMove(e)} />;
      }}
      onChange={(next) => {
        if (field.key === 'embellishments') {
          // None clears the rest; any embellishment removes None (§3).
          const toggled = [...next.filter((x) => !value.includes(x)), ...value.filter((x) => !next.includes(x))][0];
          setAttr(field.key, toggled ? toggleEmbellishment(value, toggled) : next);
        } else setAttr(field.key, field.kind === 'one' ? (next[0] ?? null) : next);
      }}
    />
  );
}

/** Five neutral circles, 1–5, with a way back to unrated (§3). Unrated is not 1. */
export function FullnessPicker({ value, onChange }: { value: number | null; onChange: (n: number | null) => void }) {
  return (
    <fieldset className="chips">
      <legend>Fullness</legend>
      <div className="dots" role="radiogroup" aria-label="Fullness">
        {FULLNESS_LABELS.map((label, i) => {
          const n = i + 1;
          return (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={value === n}
              aria-label={`${n} · ${label}`}
              className={`dot ${value !== null && n <= value ? 'dot--on' : ''}`}
              onClick={() => onChange(value === n ? null : n)}
            >
              {n}
            </button>
          );
        })}
        <span className="dots__label">{value === null ? 'Unrated' : FULLNESS_LABELS[value - 1]}</span>
        {value !== null && (
          <button type="button" className="link-button" onClick={() => onChange(null)}>
            Clear
          </button>
        )}
      </div>
    </fieldset>
  );
}

/**
 * Cataloging colors (Amanda, Dec 15): families start collapsed; chosen colors
 * stay visible above them; search and add are always at hand. Individual
 * shades only, never a whole family. Yellow Orange is one choice in both
 * Yellows and Oranges. Colors written in the item's name are offered, never
 * applied.
 */
export function ColorPicker({ value, onChange, name = '' }: { value: string[]; onChange: (ids: string[]) => void; name?: string }) {
  const { db, vocab } = useInventory();
  const { canEdit } = useAuth();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [openFams, setOpenFams] = useState<string[]>([]);
  const needle = text.trim().toLowerCase();
  const exact = vocab.colors.some((c) => c.name.toLowerCase() === needle);
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const byId = new Map(vocab.colors.map((c) => [c.id, c]));
  const fromName = colorsInName(name, vocab.colors).filter((id) => !value.includes(id));

  async function addTo(family: string) {
    if (!db || !needle || exact) return;
    setBusy(true);
    try {
      const term = await addVocabTerm(db, vocab, 'colors', text.trim(), { family });
      onChange([...value, term.id]);
      setText('');
    } finally {
      setBusy(false);
    }
  }

  const matches = needle ? vocab.colors.filter((c) => (c.active || value.includes(c.id)) && c.name.toLowerCase().includes(needle)) : [];

  return (
    <fieldset className="chips color-picker">
      <legend>Colors</legend>
      {value.length > 0 && (
        <div className="chips__list color-picker__chosen" aria-label="Chosen colors">
          {value.map((id) => (
            <button key={id} type="button" className="chip chip--on" aria-label={`Remove ${byId.get(id)?.name ?? id}`} onClick={() => toggle(id)}>
              {byId.get(id)?.name ?? id} ×
            </button>
          ))}
        </div>
      )}
      {fromName.length > 0 && (
        <div className="chips__list color-picker__hint">
          <span className="muted">In the name:</span>
          {fromName.map((id) => (
            <button key={id} type="button" className="chip chip--suggested" onClick={() => toggle(id)}>
              + {byId.get(id)?.name}
            </button>
          ))}
        </div>
      )}
      <div className="chips__add">
        <input type="search" value={text} placeholder="Find or add a color" aria-label="Find or add a color" onChange={(e) => setText(e.target.value)} />
      </div>
      {needle ? (
        <>
          <div className="chips__list">
            {matches.map((c) => (
              <button key={c.id} type="button" className={`chip ${value.includes(c.id) ? 'chip--on' : ''}`} aria-pressed={value.includes(c.id)} onClick={() => toggle(c.id)}>
                {c.name}
              </button>
            ))}
            {!matches.length && <span className="muted">No color by that name.</span>}
          </div>
          {canEdit && !exact && (
            <div className="color-picker__add">
              <span className="muted">Add “{text.trim()}” to:</span>
              <div className="chips__list">
                {COLOR_FAMILIES.map((f) => (
                  <button key={f.id} type="button" className="chip" disabled={busy} onClick={() => void addTo(f.id)}>
                    {f.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {COLOR_FAMILIES.map((fam) => {
            const shades = vocab.colors.filter((c) => (c.families ?? []).includes(fam.id) && (c.active || value.includes(c.id)));
            if (!shades.length) return null;
            const open = openFams.includes(fam.id);
            const chosen = shades.filter((c) => value.includes(c.id)).length;
            return (
              <div key={fam.id} className={`color-family ${open ? 'color-family--open' : ''}`}>
                <button
                  type="button"
                  className="color-family__toggle"
                  aria-expanded={open}
                  onClick={() => setOpenFams(open ? openFams.filter((f) => f !== fam.id) : [...openFams, fam.id])}
                >
                  <span>{fam.name}</span>
                  <span className="muted">{chosen ? `${chosen} chosen` : `${shades.length}`}</span>
                </button>
                {open && (
                  <div className="chips__list">
                    {shades.map((c) => (
                      <button key={c.id} type="button" className={`chip ${value.includes(c.id) ? 'chip--on' : ''}`} aria-pressed={value.includes(c.id)} onClick={() => toggle(c.id)}>
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {openFams.length > 0 && (
            <button type="button" className="link-button color-picker__close" onClick={() => setOpenFams([])}>
              Close colors
            </button>
          )}
        </>
      )}
    </fieldset>
  );
}
