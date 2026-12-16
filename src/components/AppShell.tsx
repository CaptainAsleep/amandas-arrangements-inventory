import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { rememberRoute } from '../lib/resume';
import { useAuth } from '../lib/auth';
import { appEnv } from '../lib/env';
import { Icon, type IconName } from './Icon';
import { UploadStatus } from '../media/UploadStatus';

const TABS: { to: string; label: string; icon: IconName }[] = [
  { to: '/find', label: 'Find', icon: 'search' },
  { to: '/totes', label: 'Totes', icon: 'tote' },
  { to: '/arrangements', label: 'Arrangements', icon: 'vase' },
  { to: '/receipts', label: 'Receipts', icon: 'receipt' },
  { to: '/staging', label: 'Staging', icon: 'table' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];

export function AppShell() {
  const { state, signOut } = useAuth();
  const member = state.status === 'member' ? state.member : null;
  const location = useLocation();
  useEffect(() => rememberRoute(location.pathname), [location.pathname]);

  return (
    <div className="shell">
      <header className="shell__header">
        <Link className="shell__brand" to="/find">
          Amanda’s Arrangements
        </Link>
      <nav className="tabs" aria-label="Main">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} className="tab">
              <Icon name={t.icon} />
              <span>{t.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="shell__meta">
          <UploadStatus />
          {appEnv !== 'prod' && (
            <span className="env-badge" title="Not live data">
              {appEnv === 'emulator' ? 'Local' : 'Test data'}
            </span>
          )}
          {member?.role === 'viewer' && (
            <span className="role-badge" title="You can view but not change anything">
              View only
            </span>
          )}
          <button className="btn btn--quiet shell__signout" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>

      <main className="shell__main">
        <Outlet />
      </main>
    </div>
  );
}
