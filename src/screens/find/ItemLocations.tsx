import { Link } from 'react-router-dom';
import { useInventory } from '../../data/InventoryProvider';
import { locationName, placePath, type HoldingRow } from '../../data/model';
import { STATUS_LABELS } from '../../domain/types';

/** R14: every place an item is, with the path to each tote's physical location. */
export function ItemLocations({ holdings, highlight }: { holdings: HoldingRow[]; highlight?: Set<string> }) {
  const { locationById, placeById } = useInventory();
  if (!holdings.length) return <span className="card__meta">None on hand</span>;
  const rows = [...holdings].sort((a, b) =>
    (locationById.get(a.locationId)?.code ?? 'zzz').localeCompare(locationById.get(b.locationId)?.code ?? 'zzz'),
  );
  return (
    <ul className="where">
      {rows.map((h) => {
        const l = locationById.get(h.locationId);
        const to = l?.kind === 'tote' ? `/totes/${l.code}` : `/staging/${h.locationId}`;
        const path = l?.kind === 'tote' ? placePath(placeById, l.placeId) : '';
        return (
          <li key={h.id} className={highlight?.has(h.locationId) ? 'where--hit' : undefined}>
            <Link to={to}>{l ? (l.kind === 'tote' ? `Tote ${l.code}` : locationName(l)) : 'Unknown place'}</Link>
            <span className="where__qty">×{h.qty}</span>
            {h.status !== 'available' && <span className="tag tag--status">{STATUS_LABELS[h.status]}</span>}
            {path && <span className="where__path">{path}</span>}
          </li>
        );
      })}
    </ul>
  );
}
