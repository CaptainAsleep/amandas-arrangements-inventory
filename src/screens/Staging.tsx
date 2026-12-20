import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { createStaging } from '../data/ops';
import { useAuth } from '../lib/auth';
import { Empty } from '../ui/controls';
import { PageHeader } from '../ui/PageHeader';
import { plural } from '../lib/format';

/** R09: named temporary places such as the sorting table. */
export function Staging() {
  const { db, ready, locations, holdings } = useInventory();
  const { canEdit } = useAuth();
  const [name, setName] = useState('');
  const areas = locations.filter((l) => l.kind === 'staging' && l.status === 'active').sort((a, b) => a.label.localeCompare(b.label));

  async function add() {
    if (!db || !name.trim()) return;
    await createStaging(db, name);
    setName('');
  }

  return (
    <section>
      <PageHeader title="Places" subtitle="Rooms and spots where pieces, arrangements and totes are kept, like the garage or a sorting table. Everything here can be found and moved any time." />
      {!ready ? (
        <p className="muted">Loading…</p>
      ) : areas.length ? (
        <ul className="link-list">
          {areas.map((a) => {
            const pieces = holdings.filter((h) => h.locationId === a.id).reduce((n, h) => n + h.qty, 0);
            const kinds = new Set(holdings.filter((h) => h.locationId === a.id).map((h) => h.productId)).size;
            return (
              <li key={a.id}>
                <Link to={`/staging/${a.id}`}>
                  <strong>{a.label}</strong>
                  <span className="muted">
                    {plural(pieces, 'piece')} · {plural(kinds, 'item')}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty>No places yet. Add one below, such as “Garage” or “Sorting table”.</Empty>
      )}
      {canEdit && (
        <div className="chips__add" style={{ marginTop: '1rem' }}>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Garage" aria-label="New place name" onKeyDown={(e) => e.key === 'Enter' && void add()} />
          <button className="btn" disabled={!name.trim()} onClick={() => void add()}>
            Add
          </button>
        </div>
      )}
    </section>
  );
}
