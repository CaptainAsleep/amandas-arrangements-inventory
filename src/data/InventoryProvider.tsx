import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { collection, doc, onSnapshot, setDoc, type Firestore } from 'firebase/firestore';
import { getFirebase } from '../lib/firebase';
import { useAuth } from '../lib/auth';
import { STARTER_VOCAB, upgradeVocab, VOCAB_SCHEMA, vocabFrom, type Vocab } from '../domain/vocab';
import type { HoldingRow, Location, Place, Product, Reserve } from './model';

/**
 * The whole working set (products, holdings, totes, places, reserves, word
 * lists) is small enough to keep live in memory: every screen reads from
 * here, search runs on the device (plan §4.3), and changes made on Amanda's
 * phone appear on the computer within a second or two (R18).
 */
export interface Inventory {
  ready: boolean;
  db: Firestore | null;
  products: Product[];
  productById: Map<string, Product>;
  holdings: HoldingRow[];
  locations: Location[];
  locationById: Map<string, Location>;
  places: Place[];
  placeById: Map<string, Place>;
  reserves: Reserve[];
  vocab: Vocab;
}

const Ctx = createContext<Inventory | null>(null);

function useLive<T>(db: Firestore | null, path: string, map: (id: string, d: Record<string, unknown>) => T): { rows: T[]; ready: boolean } {
  const [state, setState] = useState<{ rows: T[]; ready: boolean }>({ rows: [], ready: false });
  useEffect(() => {
    if (!db) return;
    return onSnapshot(
      collection(db, path),
      (snap) => setState({ rows: snap.docs.map((d) => map(d.id, d.data())), ready: true }),
      () => setState((s) => ({ ...s, ready: true })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, path]);
  return state;
}

const withId = <T,>(id: string, d: Record<string, unknown>) => ({ id, ...d }) as T;

export function InventoryProvider({ children }: { children: ReactNode }) {
  const db = getFirebase()?.db ?? null;
  const { canEdit } = useAuth();

  const products = useLive<Product>(db, 'products', (id, d) => ({
    description: '',
    categoryId: null,
    attrs: {},
    colors: [],
    seasons: [],
    holidays: [],
    ...(d as object),
    id,
  }) as unknown as Product);
  const holdings = useLive<HoldingRow>(db, 'holdings', withId);
  const locations = useLive<Location>(db, 'locations', (id, d) => ({ description: '', fullness: 0, status: 'active', ...(d as object), id }) as unknown as Location);
  const places = useLive<Place>(db, 'places', withId);
  const reserves = useLive<Reserve>(db, 'reserves', (id, d) => ({ notes: '', name: '', where: null, ...(d as object), id }) as unknown as Reserve);

  const [vocab, setVocab] = useState<Vocab>(STARTER_VOCAB);
  const [vocabReady, setVocabReady] = useState(false);
  useEffect(() => {
    if (!db) return;
    return onSnapshot(
      doc(db, 'settings', 'vocab'),
      (s) => {
        if (!s.exists()) {
          // First run: seed the starter lists, once.
          if (canEdit) void setDoc(doc(db, 'settings', 'vocab'), { ...STARTER_VOCAB, schema: VOCAB_SCHEMA });
          setVocab(STARTER_VOCAB);
        } else {
          const data = s.data() as Record<string, unknown>;
          if (Number(data.schema ?? 1) < VOCAB_SCHEMA) {
            // Classification v1.1: replace the untouched MVP starters, keep Amanda's own terms.
            const { vocab: next } = upgradeVocab(data);
            setVocab(next);
            if (canEdit) void setDoc(doc(db, 'settings', 'vocab'), { ...next, schema: VOCAB_SCHEMA });
          } else setVocab(vocabFrom(data));
        }
        setVocabReady(true);
      },
      () => setVocabReady(true),
    );
  }, [db, canEdit]);

  const value = useMemo<Inventory>(() => {
    const live = (l: Location) => l.kind !== 'test';
    const locs = locations.rows.filter(live);
    return {
      ready: products.ready && holdings.ready && locations.ready && places.ready && vocabReady,
      db,
      products: products.rows,
      productById: new Map(products.rows.map((p) => [p.id, p])),
      holdings: holdings.rows.filter((h) => h.qty > 0),
      locations: locs,
      locationById: new Map(locs.map((l) => [l.id, l])),
      places: [...places.rows].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)),
      // A tote can sit in a staging area like the garage (Michael, Dec 20), so
      // those resolve as places too, by their own id, wherever a path is shown.
      placeById: new Map([
        ...locs.filter((l) => l.kind === 'staging' && l.status === 'active').map((l) => [l.id, { id: l.id, name: l.label || 'Staging area', parentId: null, sort: 0 }] as const),
        ...places.rows.map((p) => [p.id, p] as const),
      ]),
      reserves: reserves.rows,
      vocab,
    };
  }, [db, products, holdings, locations, places, reserves, vocab, vocabReady]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useInventory(): Inventory {
  const v = useContext(Ctx);
  if (!v) throw new Error('useInventory must be inside <InventoryProvider>');
  return v;
}
