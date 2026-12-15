import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { addVocabTerm, mergeVocabTerms, reorderVocabTerms, updateVocabTerm } from '../data/ops';
import { reorderTerms } from '../domain/vocab';
import { CATEGORIES, COLOR_FAMILIES, SCOPED_LISTS, categoryName, type ColorTerm, type ScopedTerm } from '../domain/classification';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { PackingGroup, Term, VocabListKey } from '../domain/vocab';
import { useAuth } from '../lib/auth';
import { ChipPicker } from '../ui/ChipPicker';
import { Sheet } from '../ui/Sheet';
import { Field } from '../ui/controls';
import { PageHeader } from '../ui/PageHeader';

type ListMeta = { key: VocabListKey; label: string; hint: string };

/** Classification v1.1 lists, grouped the way the brief presents them. */
export const LIST_GROUPS: { heading: string; lists: ListMeta[] }[] = [
  {
    heading: 'Every item',
    lists: [
      { key: 'colors', label: 'Colors', hint: '45 shades in nine families' },
      { key: 'seasons', label: 'Seasons', hint: '' },
      { key: 'holidays', label: 'Holidays', hint: '' },
      { key: 'packingGroups', label: 'Packing groups', hint: 'What’s packed together, by when it comes out and goes back' },
    ],
  },
  {
    heading: 'Shared by several categories',
    lists: [
      { key: 'characteristics', label: 'Characteristics', hint: 'One term everywhere, offered per category' },
      { key: 'designRoles', label: 'Design Roles', hint: 'Florals and Greenery' },
      { key: 'placements', label: 'Intended Placement', hint: 'Offered per category' },
      { key: 'heights', label: 'Height', hint: 'Vessels and Finished Arrangements' },
      { key: 'lighting', label: 'Lighting', hint: 'Garlands, Wreaths, Trees, Tree Toppers' },
      { key: 'embellishments', label: 'Embellishments', hint: 'None clears the rest' },
      { key: 'greeneryTypes', label: 'Greenery Type', hint: 'Greenery, and Greenery garlands' },
      { key: 'physicalForms', label: 'Physical Form', hint: 'Florals and Greenery' },
      { key: 'stemHeights', label: 'Stem Height', hint: 'Florals and Greenery' },
    ],
  },
  {
    heading: 'Vessels',
    lists: [
      { key: 'vesselTypes', label: 'Type', hint: '' },
      { key: 'opacities', label: 'Opacity', hint: '' },
      { key: 'neckWidths', label: 'Neck Width', hint: '' },
    ],
  },
  { heading: 'Garlands and Wreaths', lists: [{ key: 'pieceTypes', label: 'Type', hint: 'One term for both, offered per category' }] },
  {
    heading: 'Christmas Trees',
    lists: [
      { key: 'treeProfiles', label: 'Profile', hint: '' },
      { key: 'lightColors', label: 'Light Color', hint: 'Pre-lit trees' },
    ],
  },
  {
    heading: 'Ornaments',
    lists: [
      { key: 'ornamentTypes', label: 'Type', hint: '' },
      { key: 'ornamentSizes', label: 'Size', hint: '' },
      { key: 'ornamentStyles', label: 'Style', hint: 'Balls only' },
      { key: 'visualEffects', label: 'Visual Effect', hint: 'Balls only' },
    ],
  },
  {
    heading: 'Decorative Accessories',
    lists: [
      { key: 'accessoryTypes', label: 'Type', hint: '' },
      { key: 'topperStyles', label: 'Tree Topper Style', hint: '' },
      { key: 'ribbonWiring', label: 'Ribbon: Wired or Unwired', hint: '' },
      { key: 'ribbonRemaining', label: 'Ribbon: Remaining', hint: '' },
    ],
  },
  { heading: 'Finished Arrangements', lists: [{ key: 'viewingOrientations', label: 'Viewing Orientation', hint: '' }] },
];

export const LISTS: ListMeta[] = LIST_GROUPS.flatMap((g) => g.lists);

export function SettingsListsIndex() {
  const { vocab } = useInventory();
  return (
    <section>
      <PageHeader back={{ to: '/settings', label: 'Settings' }} title="Word lists" />
      {LIST_GROUPS.map((g) => (
        <div key={g.heading}>
          <h2 className="list-group-heading">{g.heading}</h2>
          <ul className="link-list">
            {g.lists.map((l) => (
              <li key={l.key}>
                <Link to={`/settings/lists/${l.key}`}>
                  <strong>{l.label}</strong>
                  <span className="muted">
                    {((vocab[l.key] as Term[] | undefined) ?? []).filter((t) => t.active).length} in use{l.hint ? ` · ${l.hint}` : ''}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/**
 * Edit one list (clarification 4): add, rename everywhere (ids never change),
 * merge duplicates into another term, deactivate while keeping history.
 */
export function SettingsList() {
  const { key } = useParams() as { key: VocabListKey };
  const meta = LISTS.find((l) => l.key === key);
  const { db, vocab } = useInventory();
  const { canEdit } = useAuth();
  const [newName, setNewName] = useState('');
  const [merging, setMerging] = useState<Term | null>(null);
  const [editingGroup, setEditingGroup] = useState<PackingGroup | null>(null);
  const [scoping, setScoping] = useState<string | null>(null);
  const scopeKind: 'families' | 'categories' | null =
    key === 'colors' ? 'families' : (SCOPED_LISTS as string[]).includes(key) ? 'categories' : null;
  const [optimistic, setOptimistic] = useState<Term[] | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  if (!meta || !db)
    return (
      <p>
        Unknown list. <Link to="/settings/lists">Back</Link>
      </p>
    );
  const list = optimistic ?? (vocab[key] as Term[] | undefined) ?? [];
  const active = list.filter((t) => t.active);
  const inactive = list.filter((t) => !t.active);

  async function add() {
    if (!db || !newName.trim()) return;
    const term = await addVocabTerm(db, vocab, key, newName);
    setNewName('');
    // A new color needs a family, and a shared term needs the categories that offer it.
    if (scopeKind) setScoping(term.id);
  }

  function onDragEnd(e: DragEndEvent) {
    if (!db || !e.over || e.active.id === e.over.id) return;
    const from = String(e.active.id);
    const to = String(e.over.id);
    setOptimistic(reorderTerms(list, from, to)); // move now, save behind it
    void reorderVocabTerms(db, vocab, key, from, to).finally(() => setOptimistic(null));
  }

  const row = (t: Term, sortable = false) => (
    <SortableRow key={t.id} id={t.id} enabled={canEdit && sortable} label={t.name}>
      <div className="term-row__name">
        {canEdit ? (
          <TermName term={t} onRename={(v) => void updateVocabTerm(db, vocab, key, t.id, { name: v })} />
        ) : (
          <span className="term-name">{t.name}</span>
        )}
        {scopeKind && (
          <span className="muted term-scope">
            {scopeLabel(t, scopeKind) || (scopeKind === 'families' ? 'No family' : 'Not offered yet')}
          </span>
        )}
      </div>
      {canEdit && (
        <div className="term-row__actions">
          {scopeKind && t.active && (
            <button className="text-btn" onClick={() => setScoping(t.id)}>
              {scopeKind === 'families' ? 'Family' : 'Offered in'}
            </button>
          )}
          {key === 'packingGroups' && t.active && (
            <button className="text-btn" onClick={() => setEditingGroup(t as PackingGroup)}>
              Timing
            </button>
          )}
          {t.active && (
            <button className="text-btn" onClick={() => setMerging(t)}>
              Merge
            </button>
          )}
          <button className="text-btn" onClick={() => void updateVocabTerm(db, vocab, key, t.id, { active: !t.active })}>
            {t.active ? 'Hide' : 'Use again'}
          </button>
        </div>
      )}
    </SortableRow>
  );

  return (
    <section>
      <PageHeader back={{ to: '/settings/lists', label: 'Word lists' }} title={meta.label} subtitle={meta.hint || undefined} />
      <p className="muted">Tap a name to rename it everywhere. Hidden terms stay on items that already have them.</p>
      {canEdit && (
        <div className="chips__add" style={{ margin: '1rem 0' }}>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Add a new one"
            onKeyDown={(e) => e.key === 'Enter' && void add()}
            aria-label="New term"
          />
          <button className="btn" disabled={!newName.trim()} onClick={() => void add()}>
            Add
          </button>
        </div>
      )}
      {canEdit && active.length > 1 && (
        <p className="muted" style={{ marginTop: 0 }}>
          Drag ⠿ to reorder. The order here is the order everywhere: chips, filters and Find.
        </p>
      )}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={active.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          <ul className="term-list">{active.map((t) => row(t, true))}</ul>
        </SortableContext>
      </DndContext>
      {inactive.length > 0 && (
        <>
          <h2 style={{ marginTop: '2rem' }}>Hidden</h2>
          <ul className="term-list">{inactive.map((t) => row(t))}</ul>
        </>
      )}
      {merging && <MergeSheet listKey={key} from={merging} onClose={() => setMerging(null)} />}
      {editingGroup && <GroupSheet group={editingGroup} onClose={() => setEditingGroup(null)} />}
      {scoping && scopeKind && <ScopeSheet listKey={key} termId={scoping} kind={scopeKind} onClose={() => setScoping(null)} />}
    </section>
  );
}

function MergeSheet({ listKey, from, onClose }: { listKey: VocabListKey; from: Term; onClose: () => void }) {
  const { db, vocab } = useInventory();
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const options = (vocab[listKey] as Term[]).filter((t) => t.active && t.id !== from.id);
  async function merge() {
    if (!db || !to) return;
    setBusy(true);
    const n = await mergeVocabTerms(db, vocab, listKey, from.id, to);
    setBusy(false);
    setDone(`${n} record${n === 1 ? '' : 's'} updated.`);
  }
  return (
    <Sheet
      title={`Merge “${from.name}”`}
      open
      onClose={onClose}
      footer={
        done ? (
          <button className="btn" onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button className="btn btn--quiet" onClick={onClose}>
              Cancel
            </button>
            <button className="btn" disabled={!to || busy} onClick={() => void merge()}>
              {busy ? 'Merging…' : 'Merge'}
            </button>
          </>
        )
      }
    >
      {done ? (
        <p>
          {done} “{from.name}” is now hidden.
        </p>
      ) : (
        <>
          <p style={{ margin: 0 }}>Every item using “{from.name}” will use the term you choose instead.</p>
          <Field label="Merge into">
            <select value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Choose…</option>
              {options.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
    </Sheet>
  );
}

function GroupSheet({ group, onClose }: { group: PackingGroup; onClose: () => void }) {
  const { db, vocab } = useInventory();
  const [retrieve, setRetrieve] = useState(group.retrieve ?? '');
  const [ret, setRet] = useState(group.return ?? '');
  const [seasons, setSeasons] = useState(group.match?.seasons ?? []);
  const [holidays, setHolidays] = useState(group.match?.holidays ?? []);
  async function save() {
    if (!db) return;
    await updateVocabTerm(db, vocab, 'packingGroups', group.id, { retrieve, return: ret, match: { seasons, holidays } });
    onClose();
  }
  return (
    <Sheet
      title={group.name}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      <Field label="Comes out">
        <input type="text" value={retrieve} onChange={(e) => setRetrieve(e.target.value)} placeholder="Beginning of Christmas" />
      </Field>
      <Field label="Goes back">
        <input type="text" value={ret} onChange={(e) => setRet(e.target.value)} placeholder="Beginning of spring" />
      </Field>
      <p className="muted" style={{ margin: 0 }}>
        Suggest this group for items tagged with all of these. The most specific match wins, so Christmas + Winter beats Christmas alone.
      </p>
      <ChipPicker label="Seasons" options={vocab.seasons} value={seasons} onChange={setSeasons} />
      <ChipPicker label="Holidays" options={vocab.holidays} value={holidays} onChange={setHolidays} />
    </Sheet>
  );
}

function TermName({ term, onRename }: { term: Term; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (!editing)
    return (
      <button type="button" className="term-name" onClick={() => setEditing(true)} aria-label={`Rename ${term.name}`}>
        {term.name}
      </button>
    );
  return (
    <input
      type="text"
      defaultValue={term.name}
      autoFocus
      aria-label={`New name for ${term.name}`}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setEditing(false);
      }}
      onBlur={(e) => {
        const v = e.target.value.trim();
        if (v && v !== term.name) onRename(v);
        setEditing(false);
      }}
    />
  );
}

function SortableRow({ id, enabled, label, children }: { id: string; enabled: boolean; label: string; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: !enabled,
  });
  return (
    <li
      ref={setNodeRef}
      className={`term-row ${isDragging ? 'term-row--dragging' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      {enabled && (
        <button
          type="button"
          className="drag-handle"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${label}`}
        >
          <span aria-hidden="true">⠿</span>
        </button>
      )}
      {children}
    </li>
  );
}

function scopeLabel(t: Term, kind: 'families' | 'categories'): string {
  if (kind === 'families')
    return ((t as ColorTerm).families ?? []).map((f) => COLOR_FAMILIES.find((x) => x.id === f)?.name ?? f).join(', ');
  return ((t as ScopedTerm).categories ?? []).map((c) => categoryName(c)).join(', ');
}

/**
 * Where a shared term is offered (answer 2): adding a category here makes the
 * same term available there, with no duplicate. A color's family decides
 * which "All …" search includes it; a shade can sit in two families.
 */
function ScopeSheet({
  listKey,
  termId,
  kind,
  onClose,
}: {
  listKey: VocabListKey;
  termId: string;
  kind: 'families' | 'categories';
  onClose: () => void;
}) {
  const { db, vocab } = useInventory();
  const term = ((vocab[listKey] as Term[]) ?? []).find((t) => t.id === termId);
  const field = kind === 'families' ? 'families' : 'categories';
  const [value, setValue] = useState<string[]>(((term as unknown as Record<string, string[]>)?.[field] as string[] | undefined) ?? []);
  if (!term) return null;
  const options =
    kind === 'families'
      ? COLOR_FAMILIES.map((f) => ({ id: f.id, name: f.name, active: true }))
      : CATEGORIES.map((c) => ({ id: c.id, name: c.name, active: true }));
  async function save() {
    if (!db) return;
    await updateVocabTerm(db, vocab, listKey, termId, { [field]: value } as never);
    onClose();
  }
  return (
    <Sheet
      title={term.name}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={kind === 'families' && !value.length} onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      <p className="muted" style={{ margin: 0 }}>
        {kind === 'families'
          ? 'Choose its family. “All …” searches include it. A shade can belong to two families, like Yellow Orange.'
          : 'Offer this term in these categories. It stays one term, so a search finds it everywhere it’s used.'}
      </p>
      <ChipPicker label={kind === 'families' ? 'Family' : 'Offered in'} options={options} value={value} onChange={setValue} />
    </Sheet>
  );
}
