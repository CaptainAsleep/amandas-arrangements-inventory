import type { ReactNode } from 'react';
import { FULLNESS, type Fullness } from '../data/model';

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
      {hint && <span className="field__hint">{hint}</span>}
    </label>
  );
}

/** R10a: quick manual fullness, Amanda judges what fits. */
export function FullnessControl({ value, onChange, disabled }: { value: Fullness | null; onChange: (f: Fullness) => void; disabled?: boolean }) {
  return (
    <div className="fullness" role="radiogroup" aria-label="How full is this tote?">
      {FULLNESS.map((name, i) => (
        <button
          key={name}
          type="button"
          role="radio"
          aria-checked={value === i}
          disabled={disabled}
          className={`fullness__step ${value !== null && i <= value ? 'fullness__step--filled' : ''} ${value === i ? 'fullness__step--on' : ''}`}
          onClick={() => onChange(i as Fullness)}
          title={name}
        >
          <span>{name}</span>
        </button>
      ))}
    </div>
  );
}

export function FullnessBar({ value }: { value: Fullness }) {
  return (
    <span className="fullness-bar" aria-label={FULLNESS[value]} title={FULLNESS[value]}>
      <span style={{ width: `${(value / 5) * 100}%` }} />
    </span>
  );
}

export function QtyStepper({ value, onChange, min = 1, max }: { value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  const clamp = (n: number) => Math.max(min, max === undefined ? n : Math.min(max, n));
  return (
    <div className="stepper">
      <button type="button" aria-label="Fewer" onClick={() => onChange(clamp(value - 1))} disabled={value <= min}>
        −
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => onChange(clamp(Number.parseInt(e.target.value || '0', 10)))}
        aria-label="Quantity"
      />
      <button type="button" aria-label="More" onClick={() => onChange(clamp(value + 1))} disabled={max !== undefined && value >= max}>
        +
      </button>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
