import { useInventory } from '../data/InventoryProvider';
import { addVocabTerm } from '../data/ops';
import { suggestPackingGroup, type Term, type VocabListKey } from '../domain/vocab';
import { useAuth } from '../lib/auth';
import { ChipPicker } from '../ui/ChipPicker';
import { Field } from '../ui/controls';

export interface ProductDraft {
  name: string;
  description: string;
  kind: 'item' | 'arrangement';
  categoryId: string | null;
  typeIds: string[];
  designRoles: string[];
  characteristics: string[];
  colors: string[];
  seasons: string[];
  holidays: string[];
  packingGroupId: string | null;
}

export const EMPTY_DRAFT: ProductDraft = {
  name: '',
  description: '',
  kind: 'item',
  categoryId: null,
  typeIds: [],
  designRoles: [],
  characteristics: [],
  colors: [],
  seasons: [],
  holidays: [],
  packingGroupId: null,
};

/**
 * Classification fields (clarification 4). Everything except the name is
 * optional; every list can grow from right here without leaving the form.
 * The packing group is suggested from season/holiday tags and can be overridden.
 */
export function ProductFields({ draft, onChange, showMore }: { draft: ProductDraft; onChange: (d: ProductDraft) => void; showMore?: boolean }) {
  const { db, vocab } = useInventory();
  const { canEdit } = useAuth();
  const set = (patch: Partial<ProductDraft>) => onChange({ ...draft, ...patch });
  const add = (key: VocabListKey) => (canEdit && db ? (name: string) => addVocabTerm(db, vocab, key, name) : undefined);
  const suggestion = suggestPackingGroup(vocab.packingGroups, { seasons: draft.seasons, holidays: draft.holidays });

  // Follow the suggestion until Amanda picks a group herself.
  const withTags = (patch: Partial<ProductDraft>) => {
    const next = { ...draft, ...patch };
    const before = suggestPackingGroup(vocab.packingGroups, { seasons: draft.seasons, holidays: draft.holidays })?.id ?? null;
    const after = suggestPackingGroup(vocab.packingGroups, { seasons: next.seasons, holidays: next.holidays })?.id ?? null;
    if (draft.packingGroupId === null || draft.packingGroupId === before) next.packingGroupId = after;
    onChange(next);
  };

  return (
    <>
      <Field label="Name">
        <input type="text" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Gold berry stem, tall" />
      </Field>
      <ChipPicker label="Type" options={vocab.types} value={draft.typeIds} onChange={(typeIds) => set({ typeIds })} onAdd={add('types')} />
      <ChipPicker label="Colors" options={vocab.colors} value={draft.colors} onChange={(colors) => set({ colors })} onAdd={add('colors')} />
      <ChipPicker label="Seasons" options={vocab.seasons} value={draft.seasons} onChange={(seasons) => withTags({ seasons })} onAdd={add('seasons')} />
      <ChipPicker label="Holidays" options={vocab.holidays} value={draft.holidays} onChange={(holidays) => withTags({ holidays })} onAdd={add('holidays')} />
      <ChipPicker
        label="Packing group"
        single
        options={vocab.packingGroups as Term[]}
        value={draft.packingGroupId ? [draft.packingGroupId] : []}
        onChange={(v) => set({ packingGroupId: v[0] ?? null })}
        onAdd={add('packingGroups')}
        suggested={suggestion?.id ?? null}
      />
      <details open={showMore} className="more">
        <summary>More details</summary>
        <div className="more__body">
          <ChipPicker
            label="Category"
            single
            options={vocab.categories}
            value={draft.categoryId ? [draft.categoryId] : []}
            onChange={(v) => set({ categoryId: v[0] ?? null })}
            onAdd={add('categories')}
          />
          <ChipPicker label="Design roles" options={vocab.designRoles} value={draft.designRoles} onChange={(designRoles) => set({ designRoles })} onAdd={add('designRoles')} />
          <ChipPicker
            label="Characteristics"
            options={vocab.characteristics}
            value={draft.characteristics}
            onChange={(characteristics) => set({ characteristics })}
            onAdd={add('characteristics')}
          />
          <Field label="Notes">
            <textarea value={draft.description} onChange={(e) => set({ description: e.target.value })} placeholder="Long stem, wired, pairs well with…" />
          </Field>
        </div>
      </details>
    </>
  );
}
