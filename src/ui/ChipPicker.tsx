import { useState } from 'react';
import type { Term } from '../domain/vocab';

interface Props {
  label: string;
  options: Term[];
  value: string[];
  onChange: (ids: string[]) => void;
  /** Single choice (category, packing group). */
  single?: boolean;
  /** Adds a new term without leaving the form (clarification 4). */
  onAdd?: (name: string) => Promise<Term>;
  disabled?: boolean;
  /** Ids to mark as suggested. */
  suggested?: string | null;
}

/**
 * Tap-to-toggle chips. Typing filters the list; if nothing matches, the same
 * box adds the new term. Deactivated terms only show when already selected.
 */
export function ChipPicker({ label, options, value, onChange, single, onAdd, disabled, suggested }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const needle = text.trim().toLowerCase();
  const visible = options.filter((o) => (o.active || value.includes(o.id)) && (!needle || o.name.toLowerCase().includes(needle)));
  const exact = options.some((o) => o.name.toLowerCase() === needle);

  function toggle(id: string) {
    if (disabled) return;
    if (single) onChange(value[0] === id ? [] : [id]);
    else onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  }

  async function add() {
    if (!onAdd || !needle || exact) return;
    setBusy(true);
    try {
      const term = await onAdd(text.trim());
      onChange(single ? [term.id] : [...value.filter((v) => v !== term.id), term.id]);
      setText('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="chips" disabled={disabled}>
      <legend>{label}</legend>
      <div className="chips__list">
        {visible.map((o) => (
          <button
            type="button"
            key={o.id}
            className={`chip ${value.includes(o.id) ? 'chip--on' : ''} ${suggested === o.id ? 'chip--suggested' : ''}`}
            aria-pressed={value.includes(o.id)}
            onClick={() => toggle(o.id)}
          >
            {o.name}
            {suggested === o.id && !value.includes(o.id) ? ' · suggested' : ''}
          </button>
        ))}
        {!visible.length && <span className="muted">No match.</span>}
      </div>
      {!disabled && (
        <div className="chips__add">
          <input
            type="text"
            value={text}
            placeholder={onAdd ? `Find or add ${label.toLowerCase()}` : `Find ${label.toLowerCase()}`}
            aria-label={`Find or add ${label}`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void add();
              }
            }}
          />
          {onAdd && needle && !exact && (
            <button type="button" className="btn btn--small" disabled={busy} onClick={() => void add()}>
              Add “{text.trim()}”
            </button>
          )}
        </div>
      )}
    </fieldset>
  );
}
