/**
 * Non-stock writes: word lists, places, totes and staging areas, product
 * details, Designer's Reserve. Stock quantities only ever change through
 * src/domain/stock.ts.
 */
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  runTransaction,
  getDocs,
  increment,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { SCOPED_LISTS } from '../domain/classification';
import { ARRANGEMENT_PREFIX } from '../domain/types';
import type { ArrangementWithin } from '../domain/stock';
import { addTerm, reorderTerms, type PackingGroup, type Term, type Vocab, type VocabListKey } from '../domain/vocab';
import { mergedFieldValue, nextToteCode, totePhotos, vocabField, type Fullness, type Location, type Place, type Product, type Reserve } from './model';

// ---------- word lists ----------

async function saveList(db: Firestore, key: VocabListKey, list: Term[]): Promise<void> {
  await updateDoc(doc(db, 'settings', 'vocab'), { [key]: list });
}

/** Adds (or reactivates) a term mid-entry and returns it. */
export async function addVocabTerm(
  db: Firestore,
  vocab: Vocab,
  key: VocabListKey,
  name: string,
  /** For a color: its family. For a shared term: the category it's being added in (answer 2: not every category). */
  scope?: { family?: string; category?: string },
): Promise<Term> {
  const extra =
    key === 'packingGroups'
      ? ({ retrieve: '', return: '', match: { seasons: [], holidays: [] } } as Omit<PackingGroup, keyof Term>)
      : key === 'colors'
        ? { families: scope?.family ? [scope.family] : [] }
        : (SCOPED_LISTS as string[]).includes(key)
          ? { categories: scope?.category ? [scope.category] : [] }
          : undefined;
  const { list, term } = addTerm(vocab[key] as Term[], name, extra as never);
  await saveList(db, key, list);
  return term;
}

export async function updateVocabTerm(db: Firestore, vocab: Vocab, key: VocabListKey, id: string, patch: Partial<PackingGroup>): Promise<void> {
  const list = (vocab[key] as Term[]).map((t) => (t.id === id ? { ...t, ...patch } : t));
  await saveList(db, key, list);
}

export async function reorderVocabTerms(db: Firestore, vocab: Vocab, key: VocabListKey, fromId: string, toId: string): Promise<void> {
  await saveList(db, key, reorderTerms(vocab[key] as Term[], fromId, toId));
}

/**
 * Merges a duplicate term into another everywhere it's used (products and
 * totes), then deactivates it with a pointer to where it went. History stays
 * readable; nothing is deleted.
 */
export async function mergeVocabTerms(db: Firestore, vocab: Vocab, key: VocabListKey, from: string, to: string): Promise<number> {
  if (from === to) return 0;
  const targets = ['products', ...(key === 'packingGroups' ? ['locations'] : [])];
  let changed = 0;
  for (const col of targets) {
    const seen = new Set<string>();
    for (const { field, single } of vocabField(key)) {
      const q = single ? query(collection(db, col), where(field, '==', from)) : query(collection(db, col), where(field, 'array-contains', from));
      const snap = await getDocs(q);
      for (let i = 0; i < snap.docs.length; i += 400) {
        const batch = writeBatch(db);
        let n = 0;
        for (const d of snap.docs.slice(i, i + 400)) {
          if (seen.has(d.id)) continue; // one record using the term in two fields is updated once, with both
          seen.add(d.id);
          const upd = mergedFieldValue(d.data(), key, from, to);
          if (!upd.length) continue;
          batch.update(d.ref, { ...Object.fromEntries(upd.map((u) => [u.field, u.value])), updatedAt: serverTimestamp() });
          changed++;
          n++;
        }
        if (n) await batch.commit();
      }
    }
  }
  const list = (vocab[key] as Term[]).map((t) => (t.id === from ? { ...t, active: false, mergedInto: to } : t));
  await saveList(db, key, list);
  return changed;
}

// ---------- places ----------

export async function addPlace(db: Firestore, name: string, parentId: string | null, sort: number): Promise<string> {
  const ref = await addDoc(collection(db, 'places'), { name: name.trim(), parentId, sort });
  return ref.id;
}

export async function updatePlace(db: Firestore, id: string, patch: Partial<Omit<Place, 'id'>>): Promise<void> {
  await updateDoc(doc(db, 'places', id), patch);
}

/** Only empty places can be removed; anything stored there must move first. */
export async function removePlace(db: Firestore, id: string, places: Place[], locations: Location[]): Promise<void> {
  if (places.some((p) => p.parentId === id)) throw new Error('Move or remove the places inside it first.');
  if (locations.some((l) => l.placeId === id)) throw new Error('Some totes are recorded here. Move them first.');
  await deleteDoc(doc(db, 'places', id));
}

// ---------- totes and staging ----------

/**
 * A new, empty tote. Never writes over an existing record (Dec 20: a tote
 * renamed CW01 kept id tote-002, the next "002" landed on it and wiped it):
 * the number skips any code or id in use, and the write happens only if the
 * record doesn't exist yet, checked in the same transaction.
 */
export async function createTote(db: Firestore, existing: Location[], fields: Partial<Location> = {}): Promise<Location> {
  let code = nextToteCode(existing);
  const codes = new Set(existing.filter((l) => l.kind === 'tote').map((l) => l.code.toUpperCase()));
  for (let tries = 0; tries < 50; tries++) {
    const ref = doc(db, 'locations', `tote-${code}`);
    const made = !codes.has(code) && (await runTransaction(db, async (tx) => {
      if ((await tx.get(ref)).exists()) return false;
      tx.set(ref, { ...toteFields(code, fields), createdAt: serverTimestamp() });
      return true;
    }));
    if (made) return { ...toteFields(code, fields), id: ref.id };
    code = String(Number.parseInt(code, 10) + 1).padStart(3, '0');
  }
  throw new Error('Couldn’t find a free tote number. Try again.');
}

function toteFields(code: string, fields: Partial<Location>): Omit<Location, 'id'> {
  return {
    kind: 'tote',
    code,
    label: '',
    description: '',
    placeId: null,
    packingGroupId: null,
    fullness: 0,
    status: 'active',
    changesSincePhoto: 0,
    photoFullness: null,
    ...fields,
  };
}

export async function createStaging(db: Firestore, label: string): Promise<string> {
  const ref = await addDoc(collection(db, 'locations'), {
    kind: 'staging',
    code: '',
    label: label.trim(),
    description: '',
    placeId: null,
    packingGroupId: null,
    fullness: 0,
    status: 'active',
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function updateLocation(db: Firestore, id: string, patch: Partial<Omit<Location, 'id'>>): Promise<void> {
  await updateDoc(doc(db, 'locations', id), { ...patch, updatedAt: serverTimestamp() });
}

export async function setFullness(db: Firestore, id: string, fullness: Fullness, opts: { photoShowsIt?: boolean } = {}): Promise<void> {
  await updateLocation(db, id, { fullness, ...(opts.photoShowsIt ? { photoFullness: fullness } : {}) });
}

/**
 * Counts adds and removals toward the photo reminder (R11a). When pieces go
 * into a tote marked Empty, its fullness becomes "not assessed" rather than
 * staying Empty (Amanda, Dec 15). A fullness she set herself is left alone.
 */
export async function noteToteChange(db: Firestore, locationId: string, opts: { added?: boolean; count?: number } = {}): Promise<void> {
  const ref = doc(db, 'locations', locationId);
  const patch: Record<string, unknown> = { changesSincePhoto: increment(opts.count ?? 1) };
  if (opts.added) {
    const snap = await getDoc(ref).catch(() => null);
    if (snap?.exists() && snap.get('kind') === 'tote' && snap.get('fullness') === 0) patch.fullness = null;
  }
  await updateDoc(ref, patch).catch(() => undefined);
}

/** "Photo still represents contents" (R11a). */
export async function confirmTotePhoto(db: Firestore, tote: Location): Promise<void> {
  await updateLocation(db, tote.id, { photoConfirmedAt: new Date().toISOString(), changesSincePhoto: 0, photoFullness: tote.fullness });
}

/**
 * Takes a photo off a tote. The newest one left becomes its current photo.
 * The files are kept, only marked removed, in case it was a slip.
 */
export async function removeTotePhoto(db: Firestore, toteId: string, photoId: string): Promise<void> {
  const ref = doc(db, 'locations', toteId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const photo = snap.get('photo') as Location['photo'];
    const earlier = (snap.get('replacedPhotos') ?? []) as NonNullable<Location['replacedPhotos']>;
    if (photo?.id !== photoId) {
      tx.update(ref, { replacedPhotos: earlier.map((p) => (p.id === photoId ? { ...p, removed: true } : p)), updatedAt: serverTimestamp() });
      return;
    }
    const next = totePhotos({ replacedPhotos: earlier })[0];
    tx.update(ref, {
      photo: next ?? deleteField(),
      replacedPhotos: [...earlier.filter((p) => p.id !== next?.id), { ...photo, removed: true }],
      updatedAt: serverTimestamp(),
    });
  });
}

/**
 * Deletes an empty tote (Michael, Dec 29). It is kept as a retired record so
 * past moves still name it and its number is never handed to another tote by
 * itself. Checked against what's saved right now, not just what's on screen.
 */
export async function deleteTote(db: Firestore, id: string): Promise<void> {
  const [held, arrangements, reserves] = await Promise.all([
    getDocs(query(collection(db, 'holdings'), where('locationId', '==', id))),
    getDocs(query(collection(db, 'locations'), where('within.id', '==', id))),
    getDocs(query(collection(db, 'reserves'), where('where.id', '==', id))),
  ]);
  const inUse =
    held.docs.some((d) => (d.get('qty') as number) > 0) ||
    arrangements.docs.some((d) => d.get('status') !== 'retired') ||
    !reserves.empty;
  if (inUse) throw new Error('There’s still something in this tote. Move it first.');
  await updateLocation(db, id, { status: 'retired' });
}

// ---------- arrangements ----------

export interface NewArrangement {
  name: string;
  within: ArrangementWithin | null;
  seasons?: string[];
  notes?: string;
}

/**
 * Creates an arrangement: a named container that holds pieces (Amanda,
 * Dec 16). It starts "Partially cataloged" and empty; pieces are added later
 * through the usual placement flow, from receipts or from inventory.
 */
export async function createArrangement(db: Firestore, input: NewArrangement): Promise<string> {
  if (!input.name.trim()) throw new Error('Give the arrangement a name.');
  const id = `${ARRANGEMENT_PREFIX}${crypto.randomUUID()}`;
  const arr: Omit<Location, 'id'> = {
    kind: 'arrangement',
    code: '',
    label: input.name.trim(),
    description: input.notes?.trim() ?? '',
    placeId: null,
    packingGroupId: null,
    fullness: null,
    status: 'active',
    within: input.within,
    seasons: input.seasons ?? [],
    catalog: 'partial',
  };
  await setDoc(doc(db, 'locations', id), { ...arr, createdAt: serverTimestamp() });
  return id;
}

// ---------- products ----------

export async function updateProduct(db: Firestore, id: string, patch: Partial<Omit<Product, 'id' | 'ownedQty' | 'availableQty'>>): Promise<void> {
  await updateDoc(doc(db, 'products', id), { ...patch, updatedAt: serverTimestamp() });
}

// ---------- Designer's Reserve ----------

export async function createReserve(db: Firestore, fields: Omit<Reserve, 'id' | 'photos'>): Promise<string> {
  const ref = await addDoc(collection(db, 'reserves'), { ...fields, photos: [], createdAt: serverTimestamp() });
  return ref.id;
}

export async function updateReserve(db: Firestore, id: string, patch: Partial<Omit<Reserve, 'id'>>): Promise<void> {
  await updateDoc(doc(db, 'reserves', id), { ...patch, updatedAt: serverTimestamp() });
}
