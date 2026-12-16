import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { fullnessLabel, locationName, termName, type HoldingRow } from '../data/model';
import { findOpportunities, type Opportunity } from '../domain/consolidate';
import { categoryName } from '../domain/classification';
import { STATUS_LABELS } from '../domain/types';
import { useAuth } from '../lib/auth';
import { plural } from '../lib/format';
import { StoredImage } from '../media/StoredImage';
import { PageHeader } from '../ui/PageHeader';
import { Empty } from '../ui/controls';
import { ChangeSheet } from './ChangeSheet';

const DISMISSED = 'aa-consolidate-dismissed';
function readDismissed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DISMISSED) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}
function writeDismissed(s: Set<string>) {
  try {
    localStorage.setItem(DISMISSED, JSON.stringify([...s].slice(-500)));
  } catch {
    /* storage unavailable */
  }
}

/**
 * R13: bring like items together, gradually. Suggestions only: nothing is
 * moved until Amanda confirms a move, and she can do part now and the rest
 * later. Full totes appear as sources but are never suggested as a home.
 */
export function Consolidate() {
  const { ready, products, holdings, locations } = useInventory();
  const [dismissed, setDismissed] = useState<Set<string>>(readDismissed);
  const [showDismissed, setShowDismissed] = useState(false);
  const all = useMemo(() => findOpportunities(products, holdings, locations), [products, holdings, locations]);
  const hidden = all.filter((o) => dismissed.has(o.key));
  const shown = showDismissed ? all : all.filter((o) => !dismissed.has(o.key));

  const toggle = (key: string) => {
    const next = new Set(dismissed);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setDismissed(next);
    writeDismissed(next);
  };

  return (
    <section>
      <PageHeader
        back={{ to: '/totes', label: 'Totes' }}
        title="Consolidate"
        subtitle="Like items stored apart, and totes with room for them. Suggestions only: nothing moves until you confirm."
      />
      {!ready ? (
        <p className="muted">Loading…</p>
      ) : shown.length ? (
        <div className="opps">
          {shown.map((o) => (
            <OpportunityCard key={o.key} o={o} dismissed={dismissed.has(o.key)} onToggle={() => toggle(o.key)} />
          ))}
        </div>
      ) : (
        <Empty>{all.length ? 'You’ve set every suggestion aside.' : 'Everything that belongs together is together. Nice packing.'}</Empty>
      )}
      {hidden.length > 0 && (
        <p style={{ marginTop: '1.5rem' }}>
          <button className="link-button" onClick={() => setShowDismissed(!showDismissed)}>
            {showDismissed ? 'Hide' : 'Show'} {plural(hidden.length, 'suggestion')} you left as is
          </button>
        </p>
      )}
    </section>
  );
}

function OpportunityCard({ o, dismissed, onToggle }: { o: Opportunity; dismissed: boolean; onToggle: () => void }) {
  const { vocab, productById, locationById } = useInventory();
  const { canEdit } = useAuth();
  const [moving, setMoving] = useState<HoldingRow | null>(null);
  const home = o.home ? locationById.get(o.home.locationId) : undefined;
  const first = productById.get(o.productIds[0]!);

  const title =
    o.kind === 'group'
      ? [termName(vocab, 'packingGroups', o.packingGroupId), termName(vocab, 'colors', o.colorId), categoryName(o.categoryId)].filter(Boolean).join(' · ')
      : first?.name ?? 'Item';
  const kicker =
    o.kind === 'item'
      ? `Same item in ${o.locationIds.length} places`
      : o.kind === 'group'
        ? `${o.productIds.length} related items in ${o.locationIds.length} places`
        : 'Waiting in staging';

  const rows = [...o.holdings].sort((a, b) => {
    // the suggested home first, then by quantity
    const ah = a.locationId === o.home?.locationId ? 0 : 1;
    const bh = b.locationId === o.home?.locationId ? 0 : 1;
    return ah - bh || b.qty - a.qty;
  });

  return (
    <article className={`opp ${dismissed ? 'opp--dismissed' : ''}`}>
      <p className="step-label">{kicker}</p>
      <h2 className="opp__title">
        {o.kind === 'group' ? title : <Link to={`/items/${o.productIds[0]}`}>{title}</Link>}
      </h2>
      <p className={`opp__home ${home ? '' : 'opp__home--none'}`}>
        {home ? (
          <>
            Bring together in <strong>{locationName(home)}</strong> · {fullnessLabel(home.fullness)}
            {o.home!.reason === 'most-here' ? ', already holds the most' : `, has room in ${termName(vocab, 'packingGroups', o.packingGroupId)}`}
          </>
        ) : (
          'No tote with room yet: every tote holding these is full. Make room, or start a new tote.'
        )}
      </p>
      <ul className="rows">
        {rows.map((h) => {
          const loc = locationById.get(h.locationId);
          const p = productById.get(h.productId);
          const isHome = h.locationId === o.home?.locationId;
          const full = loc?.kind === 'tote' && (loc.fullness ?? 0) >= 5;
          return (
            <li key={h.id} className={`row ${isHome ? 'opp__row--home' : ''}`}>
              <StoredImage path={p?.photo?.thumb} alt="" />
              <div className="row__main">
                <span className="row__title">
                  {loc ? (
                    <Link to={loc.kind === 'tote' ? `/totes/${loc.code}` : `/staging/${loc.id}`}>{loc.kind === 'tote' ? `Tote ${loc.code}` : loc.label}</Link>
                  ) : (
                    'Unknown place'
                  )}
                </span>
                <div className="card__meta">
                  {o.kind === 'group' && p ? `${p.name} · ` : ''}
                  {loc?.kind === 'tote' && loc.label ? `${loc.label} · ` : ''}
                  {loc?.kind === 'tote' ? (full && !isHome ? 'Full, source only' : fullnessLabel(loc.fullness)) : 'Staging'}
                  {isHome && <span className="tag tag--home">Home</span>}
                  {h.status !== 'available' && <span className="tag tag--status">{STATUS_LABELS[h.status]}</span>}
                </div>
              </div>
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span className="row__qty">{h.qty}</span>
                {canEdit && !isHome && (
                  <button className="btn btn--quiet btn--small" onClick={() => setMoving(h)}>
                    Move
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="opp__foot">
        <span className="muted">{plural(o.pieces, 'piece')}</span>
        <button className="text-btn" onClick={onToggle}>
          {dismissed ? 'Show again' : 'Leave as is'}
        </button>
      </div>
      {moving && (
        <ChangeSheet
          productId={moving.productId}
          locationId={moving.locationId}
          status={moving.status}
          max={moving.qty}
          defaultDest={o.home?.locationId ?? ''}
          onClose={() => setMoving(null)}
        />
      )}
    </article>
  );
}
