import type { ReactNode } from 'react';

/** Centered branded card used for every pre-app screen. */
export function Gate({ children, showLogo = true }: { children: ReactNode; showLogo?: boolean }) {
  return (
    <div className="gate">
      <div className="gate__card">
        {showLogo && (
          <img className="gate__logo" src="/logo-lettering.webp" alt="Amanda’s Arrangements" width={900} height={358} />
        )}
        {children}
      </div>
    </div>
  );
}
