import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useInventory } from '../data/InventoryProvider';
import { missingForComplete } from '../data/model';
import { useAuth } from '../lib/auth';
import { STATUS_LABELS, type Status } from '../domain/types';
import { StoredImage } from '../media/StoredImage';
import { Empty } from '../ui/controls';
import { ChangeSheet } from './ChangeSheet';

/** What's in a tote or staging area, by product and status (R10, R14). */
export function Contents({ locationId, onAdd, emptyText = 'Nothing recorded here yet.' }: { locationId: string; onAdd?: () => void; emptyText?: string }) {
  const { holdings, productById } = useInventory();
  const { canEdit } = useAuth();
  const [changing, setChanging] = useState<{ productId: string; status: Status; qty: number } | null>(null);
  const rows = holdings
    .filter((h) => h.locationId === locationId)
    .map((h) => ({ h, p: productById.get(h.productId) }))
    .filter((r) => r.p)
    .sort((a, b) => a.p!.name.localeCompare(b.p!.name) || a.h.status.localeCompare(b.h.status));

  if (!rows.length)
    return (
      <Empty>
        {emptyText}
        {onAdd && (
          <div>
            <button className="btn" onClick={onAdd}>
              Add the first item
            </button>
          </div>
        )}
      </Empty>
    );
  return (
    <>
      <ul className="rows">
        {rows.map(({ h, p }) => (
          <li className="row" key={h.id}>
            <StoredImage path={p!.photo?.thumb} alt="" />
            <div className="row__main">
              <Link className="row__title" to={`/items/${p!.id}`}>
                {p!.name}
              </Link>
              <div>
                {h.status !== 'available' && <span className="tag tag--status">{STATUS_LABELS[h.status]}</span>}
                {/* Says what the item still needs, not just "Draft" (Michael, Dec 20): it's the item's details, not the tote. */}
                {missingForComplete(p!).length > 0 && <span className="tag tag--draft">Needs {missingForComplete(p!).join(', ')}</span>}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span className="row__qty">{h.qty}</span>
              {canEdit && (
                <button className="btn btn--quiet btn--small" onClick={() => setChanging({ productId: h.productId, status: h.status, qty: h.qty })}>
                  Change
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {changing && (
        <ChangeSheet
          productId={changing.productId}
          locationId={locationId}
          status={changing.status}
          max={changing.qty}
          onClose={() => setChanging(null)}
        />
      )}
    </>
  );
}
