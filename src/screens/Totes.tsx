import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { FULLNESS, placePath } from '../data/model';
import { createTote } from '../data/ops';
import { useAuth } from '../lib/auth';
import { StoredImage } from '../media/StoredImage';
import { Empty, FullnessBar } from '../ui/controls';

export function Totes() {
  const { db, ready, locations, placeById, holdings, vocab } = useInventory();
  const { canEdit } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const totes = locations
    .filter((l) => l.kind === 'tote' && l.status === 'active')
    .filter((l) => !q || `${l.code} ${l.label} ${l.description}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.code.localeCompare(b.code));

  async function add() {
    if (!db) return;
    setBusy(true);
    const tote = await createTote(db, locations);
    setBusy(false);
    navigate(`/totes/${tote.code}`);
  }

  return (
    <section>
      <div className="page-head">
        <h1>Totes</h1>
        {canEdit && (
          <button className="btn" disabled={busy || !ready} onClick={() => void add()}>
            New tote
          </button>
        )}
      </div>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tote number or label" aria-label="Find a tote" />
      <div style={{ height: '1rem' }} />
      {!ready ? (
        <p className="muted">Loading…</p>
      ) : totes.length ? (
        <div className="grid-cards">
          {totes.map((t) => {
            const pieces = holdings.filter((h) => h.locationId === t.id).reduce((n, h) => n + h.qty, 0);
            return (
              <Link key={t.id} className="card" to={`/totes/${t.code}`}>
                <StoredImage path={t.photo?.thumb} alt="" />
                <span className="card__title">
                  {t.code}
                  {t.label ? ` · ${t.label}` : ''}
                </span>
                <span className="card__meta">
                  <FullnessBar value={t.fullness} /> {FULLNESS[t.fullness]} · {pieces} pcs
                </span>
                <span className="card__meta">{placePath(placeById, t.placeId) || 'Place not set'}</span>
                {t.packingGroupId && <span className="card__meta">{vocab.packingGroups.find((g) => g.id === t.packingGroupId)?.name}</span>}
              </Link>
            );
          })}
        </div>
      ) : (
        <Empty>{q ? 'No tote matches.' : canEdit ? 'No totes yet. Tap “New tote” to number the first one 001.' : 'No totes yet.'}</Empty>
      )}

      <div className="section">
        <h2>
          Designer’s Reserve <Link to="/reserve" className="btn btn--quiet btn--small">Open</Link>
        </h2>
        <p className="muted">Loose flower heads, leaves, berries and salvaged pieces, kept as a visual reference.</p>
      </div>
    </section>
  );
}
