import { useEffect, type MouseEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { trail } from '../lib/trail';

/**
 * Back to the last page she was on. `fallback` is the page's usual parent, used
 * only when there is nowhere to go back to (opened from a link, for example).
 */
function BackLink({ fallback }: { fallback: { to: string; label: string } }) {
  const { key } = useLocation();
  const navigate = useNavigate();
  const prev = trail.previous(key);
  const to = prev?.entry.path ?? fallback.to;

  function go(e: MouseEvent) {
    // Opening in a new tab still works as a normal link.
    if (!prev || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (prev.viaHistory) return navigate(-1);
    trail.drop(key);
    navigate(to, { replace: true });
  }

  return (
    <Link className="page-header__back" to={to} onClick={go}>
      <span aria-hidden="true">‹</span>
      <span className="page-header__back-label">{prev ? (prev.entry.label ?? 'Back') : fallback.label}</span>
    </Link>
  );
}

/**
 * One header pattern for every page: optional back link
 * (to the last page visited; `back` is the fallback), title, a quiet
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
  const { key } = useLocation();
  // The next page's back link is named after this page.
  useEffect(() => {
    if (typeof title === 'string') trail.label(key, title);
  }, [key, title]);

  return (
    <header className="page-header">
      {back && <BackLink fallback={back} />}
      <div className="page-header__row">
        <h1>{title}</h1>
        {actions && <div className="page-header__actions">{actions}</div>}
      </div>
      {subtitle && <p className="page-header__sub">{subtitle}</p>}
    </header>
  );
}
