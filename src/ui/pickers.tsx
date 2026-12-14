import { useInventory } from '../data/InventoryProvider';
import { locationName, placePath } from '../data/model';

/** All storage places as readable paths, deepest last. */
export function PlaceSelect({ value, onChange, id, emptyLabel = 'Not assigned yet' }: { value: string | null; onChange: (id: string | null) => void; id?: string; emptyLabel?: string }) {
  const { places, placeById } = useInventory();
  const options = places.map((p) => ({ id: p.id, label: placePath(placeById, p.id) })).sort((a, b) => a.label.localeCompare(b.label));
  return (
    <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{emptyLabel}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Totes and staging areas (and, later, client homes). */
export function LocationSelect({ value, onChange, exclude, id }: { value: string; onChange: (id: string) => void; exclude?: string; id?: string }) {
  const { locations } = useInventory();
  const active = locations.filter((l) => l.status === 'active' && l.id !== exclude);
  const totes = active.filter((l) => l.kind === 'tote').sort((a, b) => a.code.localeCompare(b.code));
  const staging = active.filter((l) => l.kind === 'staging').sort((a, b) => a.label.localeCompare(b.label));
  const clients = active.filter((l) => l.kind === 'client');
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose…</option>
      {!!staging.length && (
        <optgroup label="Staging">
          {staging.map((l) => (
            <option key={l.id} value={l.id}>
              {locationName(l)}
            </option>
          ))}
        </optgroup>
      )}
      {!!totes.length && (
        <optgroup label="Totes">
          {totes.map((l) => (
            <option key={l.id} value={l.id}>
              {locationName(l)}
            </option>
          ))}
        </optgroup>
      )}
      {!!clients.length && (
        <optgroup label="Client homes">
          {clients.map((l) => (
            <option key={l.id} value={l.id}>
              {locationName(l)}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
