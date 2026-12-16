export type IconName = 'search' | 'tote' | 'receipt' | 'table' | 'settings' | 'camera' | 'plus' | 'chevron' | 'image' | 'filter' | 'vase';

/** Thin-line icons drawn to sit quietly beside the serif type. */
export function Icon({ name, size }: { name: IconName; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" width={size} height={size} className="icon">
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
  camera: (
    <>
      <path d="M3.5 8.5A1.5 1.5 0 0 1 5 7h2.5l1.5-2h6l1.5 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  chevron: <path d="M9 6l6 6-6 6" />,
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
      <circle cx="9" cy="10" r="1.8" />
      <path d="M4 17l5-4.5 4 3.5 3-2.5 4.5 3.5" />
    </>
  ),
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  vase: (
    <>
      <path d="M9 13h6l-.6 6.4a1.8 1.8 0 0 1-1.8 1.6h-1.2a1.8 1.8 0 0 1-1.8-1.6z" />
      <path d="M12 13V7M12 10c-1.6-.3-3-1.6-3.3-3.4M12 9c1.4-.2 2.8-1.3 3.2-3" />
      <circle cx="12" cy="5.2" r="1.7" />
      <circle cx="8.4" cy="5.6" r="1.3" />
      <circle cx="15.6" cy="5" r="1.3" />
    </>
  ),
};
