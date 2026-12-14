import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getFirebase } from '../lib/firebase';
import { firebaseBackend } from './firebaseBackend';
import { UploadQueue, type QueueSummary } from './queue';

interface UploadsValue {
  queue: UploadQueue | null;
  summary: QueueSummary;
}

const EMPTY: QueueSummary = { durable: true, pending: 0, uploading: 0, failed: 0, blocked: 0, items: [] };
const Ctx = createContext<UploadsValue>({ queue: null, summary: EMPTY });

let singleton: UploadQueue | null = null;

export function UploadsProvider({ children }: { children: ReactNode }) {
  const fb = getFirebase();
  const queue = useMemo(() => {
    if (!fb) return null;
    singleton ??= new UploadQueue(firebaseBackend(fb.db, fb.storage));
    return singleton;
  }, [fb]);
  const [summary, setSummary] = useState<QueueSummary>(EMPTY);

  useEffect(() => {
    if (!queue) return;
    const off = queue.subscribe(setSummary);
    void queue.start();
    // Ask the browser not to evict queued photos (installed home-screen apps are exempt anyway).
    void navigator.storage?.persist?.().catch(() => undefined);
    return () => {
      off();
    };
  }, [queue]);

  return <Ctx.Provider value={{ queue, summary }}>{children}</Ctx.Provider>;
}

export function useUploads(): UploadsValue {
  return useContext(Ctx);
}
