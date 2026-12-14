export type IconName = 'search' | 'tote' | 'receipt' | 'table' | 'settings';

/** Thin-line icons drawn to sit quietly beside the serif type. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

const PATHS: Record<IconName, React.ReactNode> = {
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5" />
    </>
  ),
  tote: (
    <>
      <path d="M3.5 8h17l-1.5 11a1.5 1.5 0 0 1-1.5 1.3H6.5A1.5 1.5 0 0 1 5 19L3.5 8z" />
      <path d="M2.5 5.5h19V8h-19z" />
      <path d="M9.5 12h5" />
    </>
  ),
  receipt: (
    <>
      <path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z" />
      <path d="M9 8h6M9 11.5h6M9 15h4" />
    </>
  ),
  table: (
    <>
      <path d="M3 9h18" />
      <path d="M5 9v10M19 9v10" />
      <path d="M8 9V6.5c0-.8.7-1.5 1.5-1.5h5c.8 0 1.5.7 1.5 1.5V9" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" />
    </>
  ),
};
