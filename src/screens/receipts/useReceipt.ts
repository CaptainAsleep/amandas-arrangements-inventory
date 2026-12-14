import { useEffect, useState } from 'react';
import { collection, collectionGroup, doc, onSnapshot } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import type { ReceiptLine } from '../../domain/receipts';
import type { ReceiptDoc } from '../../data/receiptOps';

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
