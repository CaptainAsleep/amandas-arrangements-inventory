import { Gate } from './Gate';

export function Loading() {
  return (
    <Gate>
      <p className="eyebrow" aria-live="polite">
        One moment…
      </p>
    </Gate>
  );
}
