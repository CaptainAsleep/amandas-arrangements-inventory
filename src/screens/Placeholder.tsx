import { useAuth } from '../lib/auth';

interface Props {
  title: string;
  milestone: string;
  items: string[];
}

/** Stand-in for screens that arrive in later milestones. */
export function Placeholder({ title, milestone, items }: Props) {
  const { canEdit } = useAuth();
  return (
    <section>
      <p className="eyebrow">Coming in {milestone}</p>
      <h1>{title}</h1>
      <div className="placeholder">
        <p style={{ margin: 0 }}>This section will cover:</p>
        <ul>
          {items.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      </div>
      {!canEdit && (
        <p className="muted" style={{ marginTop: '1rem' }}>
          You have view-only access here.
        </p>
      )}
    </section>
  );
}
