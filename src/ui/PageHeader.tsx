import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * One header pattern for every page: optional back link, title, a quiet
 * subtitle line, and actions that stay top-right and never wrap under the title.
 */
export function PageHeader({
  back,
  title,
  subtitle,
  actions,
}: {
  back?: { to: string; label: string };
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      {back && (
        <Link className="page-header__back" to={back.to}>
          <span aria-hidden="true">‹</span> {back.label}
        </Link>
      )}
      <div className="page-header__row">
        <h1>{title}</h1>
        {actions && <div className="page-header__actions">{actions}</div>}
      </div>
      {subtitle && <p className="page-header__sub">{subtitle}</p>}
    </header>
  );
}
