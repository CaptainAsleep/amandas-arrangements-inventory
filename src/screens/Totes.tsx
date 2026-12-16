import { useMemo, useState } from 'react';
import { findOpportunities } from '../domain/consolidate';
import { Link, useNavigate } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { fullnessLabel, placePath } from '../data/model';
import { createTote } from '../data/ops';
import { useAuth } from '../lib/auth';
import { StoredImage } from '../media/StoredImage';
import { Empty } from '../ui/controls';
import { PageHeader } from '../ui/PageHeader';
import { Icon } from '../components/Icon';
import { plural } from '../lib/format';

export function Totes() {
  const { db, ready, locations, placeById, holdings, vocab, products } = useInventory();
  const { canEdit } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const totes = locations
    .filter((l) => l.kind === 'tote' && l.status === 'active')
    .filter((l) => !q || `${l.code} ${l.label} ${l.description}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.code.localeCompare(b.code));

  const suggestions = useMemo(() => findOpportunities(products, holdings, locations).length, [products, holdings, locations]);

  async function add() {
    if (!db) return;
    setBusy(true);
    const tote = await createTote(db, locations);
    setBusy(false);
    navigate(`/totes/${tote.code}`);
  }

  return (
    <section>
      <PageHeader
        title="Totes"
        actions={
          <>
            {suggestions > 0 && (
              <Link className="btn btn--quiet btn--small" to="/consolidate">
                Consolidate · {suggestions}
              </Link>
            )}
            {canEdit && (
              <button className="btn btn--small" disabled={busy || !ready} onClick={() => void add()}>
                New tote
              </button>
            )}
          </>
        }
      />
      {locations.some((l) => l.kind === 'tote') && (
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tote number or label" aria-label="Find a tote" style={{ marginBottom: '1rem' }} />
      )}
      {!ready ? (
        <p className="muted">Loading…</p>
      ) : totes.length ? (
        <div className="grid-cards">
          {totes.map((t) => {
            const pieces = holdings.filter((h) => h.locationId === t.id).reduce((n, h) => n + h.qty, 0);
            const pg = t.packingGroupId ? vocab.packingGroups.find((g) => g.id === t.packingGroupId)?.name : null;
            return (
              <Link key={t.id} className="tote-card" to={`/totes/${t.code}`}>
                <StoredImage path={t.photo?.thumb} alt="" />
                <div className="tote-card__fill" title={fullnessLabel(t.fullness, pieces)}>
                  <span style={{ width: `${((t.fullness ?? 0) / 5) * 100}%` }} />
                </div>
                <span className="tote-card__code">{t.code}</span>
                {t.label && <span className="tote-card__label">{t.label}</span>}
                <span className="tote-card__meta">
                  {plural(pieces, 'piece')} · {fullnessLabel(t.fullness, pieces)}
                </span>
                <span className="tote-card__meta">{placePath(placeById, t.placeId) || 'Place not set'}</span>
                {pg && <span className="tote-card__meta">{pg}</span>}
              </Link>
            );
          })}
        </div>
      ) : (
        <Empty>
          {q ? 'No tote matches.' : 'No totes yet.'}
          {!q && canEdit && (
            <div>
              <button className="btn" onClick={() => void add()}>
                Number the first tote 001
              </button>
            </div>
          )}
        </Empty>
      )}

      <Link to="/reserve" className="reserve-link">
        <span>
          <strong>Designer’s Reserve</strong>
          <span className="muted">Loose heads, leaves, berries and salvaged pieces, kept as a visual reference.</span>
        </span>
        <Icon name="chevron" size={20} />
      </Link>
    </section>
  );
}
