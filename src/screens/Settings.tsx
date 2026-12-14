import { Link } from 'react-router-dom';

export function Settings() {
  return (
    <section>
      <p className="eyebrow">Settings</p>
      <h1>Settings</h1>
      <ul className="link-list">
        <li>
          <Link to="/settings/photo-check">
            <strong>Photo check</strong>
            <span className="muted">Try the camera, photo sizes and saving on this device.</span>
          </Link>
        </li>
      </ul>
      <div className="placeholder" style={{ marginTop: '1.5rem' }}>
        <p className="eyebrow" style={{ margin: 0 }}>Coming in M3</p>
        <ul>
          <li>Word lists: categories, types, design roles, characteristics, colors, seasons, holidays, packing groups</li>
          <li>Storage places</li>
          <li>Export everything</li>
        </ul>
      </div>
    </section>
  );
}
