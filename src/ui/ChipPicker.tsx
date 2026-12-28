import { useEffect, useRef, useState, type ReactNode } from 'react';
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
  /** Show the find box all the time (long lists). Otherwise it opens from "+ Add". */
  searchable?: boolean;
  /** Shown under the box for what's typed so far (e.g. it belongs in another category). */
  note?: (text: string) => ReactNode;
}

/**
 * Tap-to-toggle chips. Short lists show only their choices plus a compact
 * "+ Add" that opens the find-or-add box in place (Amanda, Dec 15: no
 * permanent text box under every list). Nothing entered is lost by opening or
 * closing it. Deactivated terms only show when already selected.
 */
export function ChipPicker({ label, options, value, onChange, single, onAdd, disabled, suggested, searchable, note }: Props) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const showBox = searchable || open;
  const needle = showBox ? text.trim().toLowerCase() : '';
  const visible = options.filter((o) => (o.active || value.includes(o.id)) && (!needle || o.name.toLowerCase().includes(needle)));
  const noted = needle && note ? note(text.trim()) : null;
  const exact = options.some((o) => o.name.toLowerCase() === needle);

  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);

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
      if (!searchable) setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  function close() {
    setText('');
    setOpen(false);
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
        {!disabled && onAdd && !searchable && !open && (
          <button type="button" className="chip chip--add" aria-label={`Add to ${label}`} onClick={() => setOpen(true)}>
            + Add
          </button>
        )}
      </div>
      {!disabled && showBox && (
        <div className="chips__add">
          <input
            ref={input}
            type="text"
            value={text}
            placeholder={onAdd ? `Find or add ${label.toLowerCase()}` : `Find ${label.toLowerCase()}`}
            aria-label={`Find or add ${label}`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                // With a note showing (it belongs elsewhere), adding here takes a deliberate tap.
                if (!noted) void add();
              }
              if (e.key === 'Escape' && !searchable) {
                e.preventDefault();
                e.stopPropagation();
                close();
              }
            }}
          />
          {onAdd && needle && !exact && (
            <button type="button" className="btn btn--small" disabled={busy} onClick={() => void add()}>
              Add “{text.trim()}”
            </button>
          )}
          {!searchable && (
            <button type="button" className="btn btn--small btn--quiet" onClick={close}>
              Done
            </button>
          )}
        </div>
      )}
      {!disabled && noted}
    </fieldset>
  );
}
