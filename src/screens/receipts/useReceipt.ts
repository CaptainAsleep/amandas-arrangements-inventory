import { useEffect, useState } from 'react';
import { collection, collectionGroup, doc, onSnapshot, query, where } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import type { ReceiptLine } from '../../domain/receipts';
import type { ReceiptDoc } from '../../data/receiptOps';
import { portionProducts, type StoreSetting, type StoredTask } from '../../domain/tasks';

export function useReceipts(db: Firestore | null) {
  const [rows, setRows] = useState<ReceiptDoc[] | null>(null);
  useEffect(() => {
    if (!db) return;
    return onSnapshot(collection(db, 'receipts'), (s) => setRows(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReceiptDoc, 'id'>) }))));
  }, [db]);
  return rows;
}

/** All lines of all receipts, keyed by receipt id, for search. */
export function useAllLines(db: Firestore | null) {
  const [byReceipt, setByReceipt] = useState<Map<string, ReceiptLine[]>>(new Map());
  useEffect(() => {
    if (!db) return;
    return onSnapshot(
      collectionGroup(db, 'lines'),
      (s) => {
        const m = new Map<string, ReceiptLine[]>();
        for (const d of s.docs) {
          const rid = d.ref.parent.parent?.id;
          if (!rid) continue;
          const arr = m.get(rid) ?? [];
          arr.push({ id: d.id, ...(d.data() as Omit<ReceiptLine, 'id'>) });
          m.set(rid, arr);
        }
        setByReceipt(m);
      },
      () => undefined,
    );
  }, [db]);
  return byReceipt;
}

export function useReceipt(db: Firestore | null, id: string | undefined) {
  const [receipt, setReceipt] = useState<ReceiptDoc | null | undefined>(undefined);
  const [lines, setLines] = useState<ReceiptLine[]>([]);
  useEffect(() => {
    if (!db || !id) return;
    const a = onSnapshot(doc(db, 'receipts', id), (s) => setReceipt(s.exists() ? { id: s.id, ...(s.data() as Omit<ReceiptDoc, 'id'>) } : null));
    const b = onSnapshot(collection(db, 'receipts', id, 'lines'), (s) =>
      setLines(
        s.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ReceiptLine, 'id'>) }))
          .sort((x, y) => x.seq - y.seq),
      ),
    );
    return () => {
      a();
      b();
    };
  }, [db, id]);
  return { receipt, lines };
}

/** The receipt's stored cataloging tasks (combined and split; brief §7–8). */
export function useStoredTasks(db: Firestore | null, id: string | undefined) {
  const [tasks, setTasks] = useState<StoredTask[]>([]);
  useEffect(() => {
    if (!db || !id) return;
    return onSnapshot(
      collection(db, 'receipts', id, 'tasks'),
      (s) => setTasks(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StoredTask, 'id'>) }))),
      () => undefined,
    );
  }, [db, id]);
  return tasks;
}

/** The item each split portion's pieces went to, live from the receipt's purchase records. */
export function usePortionItems(db: Firestore | null, id: string | undefined) {
  const [items, setItems] = useState<Map<string, string[]>>(new Map());
  useEffect(() => {
    if (!db || !id) return;
    return onSnapshot(
      query(collection(db, 'acquisitions'), where('receiptId', '==', id)),
      (s) => setItems(portionProducts(s.docs.map((d) => d.data() as { taskId?: string | null; productId: string; units: number }))),
      () => undefined,
    );
  }, [db, id]);
  return items;
}

/** What each store's printed item numbers mean (settings/stores; brief §6). */
export function useStoreSettings(db: Firestore | null) {
  const [stores, setStores] = useState<Record<string, StoreSetting>>({});
  useEffect(() => {
    if (!db) return;
    return onSnapshot(
      doc(db, 'settings', 'stores'),
      (s) => setStores(((s.exists() ? s.get('stores') : null) as Record<string, StoreSetting> | null) ?? {}),
      () => undefined,
    );
  }, [db]);
  return stores;
}
