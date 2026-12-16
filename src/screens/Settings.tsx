import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { PageHeader } from '../ui/PageHeader';

export function Settings() {
  const { state, signOut } = useAuth();
  const email = state.status === 'member' ? state.member.email : '';
  return (
    <section>
      <PageHeader title="Settings" />
      <ul className="link-list">
        <li>
          <Link to="/settings/lists">
            <strong>Word lists</strong>
            <span className="muted">Colors, seasons, packing groups, and every category's choices.</span>
          </Link>
        </li>
        <li>
          <Link to="/settings/places">
            <strong>Storage places</strong>
            <span className="muted">Storage unit, walls, shelves: as specific as you like.</span>
          </Link>
        </li>
        <li>
          <Link to="/settings/stores">
            <strong>Stores</strong>
            <span className="muted">How each store prints item numbers, for combining receipt lines.</span>
          </Link>
        </li>
        <li>
          <Link to="/settings/photo-check">
            <strong>Photo check</strong>
            <span className="muted">Try the camera, photo sizes and saving on this device.</span>
          </Link>
        </li>
      </ul>
      <div className="placeholder" style={{ marginTop: '1.5rem' }}>
        <p className="eyebrow" style={{ margin: 0 }}>Coming later</p>
        <ul>
          <li>Export everything</li>
        </ul>
      </div>
      <div className="settings-signout">
        <p className="muted">Signed in as {email}</p>
        <button className="btn btn--quiet" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </section>
  );
}
