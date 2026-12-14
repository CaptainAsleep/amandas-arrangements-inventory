import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { addVocabTerm, mergeVocabTerms, updateVocabTerm } from '../data/ops';
import type { PackingGroup, Term, VocabListKey } from '../domain/vocab';
import { useAuth } from '../lib/auth';
import { ChipPicker } from '../ui/ChipPicker';
import { Sheet } from '../ui/Sheet';
import { Field } from '../ui/controls';
import { PageHeader } from '../ui/PageHeader';

export const LISTS: { key: VocabListKey; label: string; hint: string }[] = [
  { key: 'packingGroups', label: 'Packing groups', hint: 'What’s packed together, by when it comes out and goes back.' },
  { key: 'categories', label: 'Categories', hint: 'Broad groups such as Florals or Vessels.' },
  { key: 'types', label: 'Types', hint: 'What a piece is: stem, berries, garland, urn…' },
  { key: 'designRoles', label: 'Design roles', hint: 'How it’s used in a design: focal, filler, background stem…' },
  { key: 'characteristics', label: 'Characteristics', hint: 'Physical traits: tall, flexible, metallic…' },
  { key: 'colors', label: 'Color families', hint: '' },
  { key: 'seasons', label: 'Seasons', hint: '' },
  { key: 'holidays', label: 'Holidays', hint: '' },
];

export function SettingsListsIndex() {
  const { vocab } = useInventory();
  return (
    <section>
      <PageHeader back={{ to: '/settings', label: 'Settings' }} title="Word lists" />
      <ul className="link-list">
        {LISTS.map((l) => (
          <li key={l.key}>
            <Link to={`/settings/lists/${l.key}`}>
              <strong>{l.label}</strong>
              <span className="muted">
                {(vocab[l.key] as Term[]).filter((t) => t.active).length} in use{l.hint ? ` · ${l.hint}` : ''}
              </span>
            </Link>
          </li>
        ))}
      </ul>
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
  if (!meta || !db) return <p>Unknown list. <Link to="/settings/lists">Back</Link></p>;
  const list = vocab[key] as Term[];
  const active = list.filter((t) => t.active);
  const inactive = list.filter((t) => !t.active);

  async function add() {
    if (!db || !newName.trim()) return;
    await addVocabTerm(db, vocab, key, newName);
    setNewName('');
  }

  const row = (t: Term) => (
    <li key={t.id} className="term-row">
      {canEdit ? <TermName term={t} onRename={(v) => void updateVocabTerm(db, vocab, key, t.id, { name: v })} /> : <span className="term-name">{t.name}</span>}
      {canEdit && (
        <div className="term-row__actions">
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
    </li>
  );

  return (
    <section>
      <PageHeader back={{ to: '/settings/lists', label: 'Word lists' }} title={meta.label} subtitle={meta.hint || undefined} />
      <p className="muted">Tap a name to rename it everywhere. Hidden terms stay on items that already have them.</p>
      {canEdit && (
        <div className="chips__add" style={{ margin: '1rem 0' }}>
          <input type="text" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Add a new one" onKeyDown={(e) => e.key === 'Enter' && void add()} aria-label="New term" />
          <button className="btn" disabled={!newName.trim()} onClick={() => void add()}>
            Add
          </button>
        </div>
      )}
      <ul className="term-list">{active.map(row)}</ul>
      {inactive.length > 0 && (
        <>
          <h2 style={{ marginTop: '2rem' }}>Hidden</h2>
          <ul className="term-list">{inactive.map(row)}</ul>
        </>
      )}
      {merging && <MergeSheet listKey={key} from={merging} onClose={() => setMerging(null)} />}
      {editingGroup && <GroupSheet group={editingGroup} onClose={() => setEditingGroup(null)} />}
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
        <p>{done} “{from.name}” is now hidden.</p>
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
