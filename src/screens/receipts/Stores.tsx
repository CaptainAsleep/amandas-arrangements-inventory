import { useMemo, useState } from 'react';
import { useInventory } from '../../data/InventoryProvider';
import { ITEM_NUMBER_LABELS, STORE_DEFAULTS, storeKey, storeSetting } from '../../domain/tasks';
import { useAuth } from '../../lib/auth';
import { PageHeader } from '../../ui/PageHeader';
import { Empty } from '../../ui/controls';
import { StoreSheet } from './ReviewSheets';
import { useReceipts, useStoreSettings } from './useReceipt';

/** Settings → Stores: what each store's printed item numbers mean (brief §6). */
export function Stores() {
  const { db } = useInventory();
  const { canEdit } = useAuth();
  const receipts = useReceipts(db);
  const saved = useStoreSettings(db);
  const [editing, setEditing] = useState<string | null>(null);

  const stores = useMemo(() => {
    const names = new Map<string, string>();
    for (const [k, v] of Object.entries(STORE_DEFAULTS)) names.set(k, v.name);
    for (const [k, v] of Object.entries(saved)) names.set(k, v.name);
    for (const r of receipts ?? []) {
      const k = storeKey(r.retailer);
      if (k && !names.has(k)) names.set(k, r.retailer.replace(/\s*#\s*\d+\s*$/, '').trim());
    }
    return [...names.entries()].map(([key, name]) => ({ key, name, setting: storeSetting(name, saved) })).sort((a, b) => a.name.localeCompare(b.name));
  }, [receipts, saved]);

  const open = stores.find((s) => s.key === editing);
  return (
    <section>
      <PageHeader back={{ to: '/settings', label: 'Settings' }} title="Stores" />
      <p className="muted" style={{ marginTop: 0 }}>
        How each store prints item numbers. Product-specific numbers let lines of the same product on one receipt be combined for you.
        New stores start as Unknown.
      </p>
      {stores.length ? (
        <ul className="rows">
          {stores.map((s) => (
            <li key={s.key} className="row row--noimg">
              <button type="button" className="line__main" disabled={!canEdit} onClick={() => setEditing(s.key)}>
                <span className="row__title">{s.name}</span>
                <span className="card__meta">
                  {ITEM_NUMBER_LABELS[s.setting.itemNumbers]}
                  {s.setting.assorted.length ? ` · ${s.setting.assorted.length} assorted number${s.setting.assorted.length === 1 ? '' : 's'}` : ''}
                </span>
              </button>
              <span />
              <span />
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No stores yet. They appear here as receipts are added.</Empty>
      )}
      {open && <StoreSheet retailer={open.name} setting={open.setting} onClose={() => setEditing(null)} />}
    </section>
  );
}
