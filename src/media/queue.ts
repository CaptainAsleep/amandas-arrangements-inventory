import { openDB, type IDBPDatabase } from 'idb';
import { extensionFor, photoFolder, type PhotoTarget } from './sizing';
import type { ProcessedImage } from './process';

/**
 * Upload queue (R11, R19).
 *
 * A captured photo is written to IndexedDB on the phone FIRST, then uploaded.
 * The record (product, tote, receipt, reserve) is pointed at the new photo
 * only after every file uploaded successfully, so:
 *   - closing the app, losing signal or a failed upload never loses a photo;
 *   - a tote never points at a half-uploaded photo;
 *   - the previous photo stays in place until the new one is safely saved.
 * Failed uploads retry with backoff and on reconnect. This same queue is
 * what offline mode (R17/R19a) will lean on later.
 */

export type PhotoMode = 'replace' | 'append';

export interface StoredPhoto {
  id: string;
  original: string;
  preview: string | null;
  thumb: string | null;
  contentType: string;
  width: number | null;
  height: number | null;
  bytes: number;
  takenAt: string;
}

export interface QueuedPhoto {
  id: string;
  target: PhotoTarget;
  mode: PhotoMode;
  original: Blob;
  contentType: string;
  preview: Blob | null;
  thumb: Blob | null;
  width: number | null;
  height: number | null;
  createdAt: number;
  attempts: number;
  state: 'pending' | 'uploading' | 'failed' | 'blocked';
  error: string | null;
  nextTryAt: number;
}

export interface UploadBackend {
  upload(path: string, blob: Blob, contentType: string): Promise<void>;
  /** Point the target record at the stored photo. Called only after all uploads succeed. */
  commit(item: QueuedPhoto, stored: StoredPhoto): Promise<void>;
}

export interface QueueStore {
  put(item: QueuedPhoto): Promise<void>;
  delete(id: string): Promise<void>;
  all(): Promise<QueuedPhoto[]>;
}

export interface QueueSummary {
  /** False when photos can only be held until the app closes (the phone refused local storage). */
  durable: boolean;
  pending: number;
  uploading: number;
  failed: number;
  blocked: number;
  items: Pick<QueuedPhoto, 'id' | 'target' | 'state' | 'error' | 'attempts'>[];
}

const DB_NAME = 'aa-inventory';
const STORE = 'uploads';

interface StoredBlob {
  bytes: ArrayBuffer;
  type: string;
}
type Serialized = Omit<QueuedPhoto, 'original' | 'preview' | 'thumb'> & {
  original: StoredBlob;
  preview: StoredBlob | null;
  thumb: StoredBlob | null;
};

/*
 * Blobs are stored as raw bytes. WebKit (iOS Safari) can refuse to put File
 * and Blob objects into IndexedDB ("Error preparing Blob/File data"), most
 * often for files straight from a camera input and in private browsing.
 * ArrayBuffers store reliably everywhere.
 */
async function toStored(b: Blob): Promise<StoredBlob> {
  return { bytes: await b.arrayBuffer(), type: b.type };
}
function fromStored(s: StoredBlob): Blob {
  return new Blob([s.bytes], { type: s.type });
}
async function serialize(i: QueuedPhoto): Promise<Serialized> {
  return {
    ...i,
    original: await toStored(i.original),
    preview: i.preview ? await toStored(i.preview) : null,
    thumb: i.thumb ? await toStored(i.thumb) : null,
  };
}
function deserialize(s: Serialized): QueuedPhoto {
  return {
    ...s,
    original: fromStored(s.original),
    preview: s.preview ? fromStored(s.preview) : null,
    thumb: s.thumb ? fromStored(s.thumb) : null,
  };
}

export interface DurableQueueStore extends QueueStore {
  /** False once the phone refused to store a photo and memory is being used instead. */
  isDurable(): boolean;
}

export function idbQueueStore(): DurableQueueStore {
  let dbp: Promise<IDBPDatabase> | null = null;
  const memory = new Map<string, QueuedPhoto>();
  let durable = typeof indexedDB !== 'undefined';
  const db = () =>
    (dbp ??= openDB(DB_NAME, 2, {
      upgrade(d) {
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' });
      },
    }));
  return {
    isDurable: () => durable,
    async put(item) {
      if (durable) {
        try {
          await (await db()).put(STORE, await serialize(item));
          return;
        } catch {
          // Keep working this session rather than losing the photo; the UI warns.
          durable = false;
        }
      }
      memory.set(item.id, item);
    },
    async delete(id) {
      memory.delete(id);
      if (durable) await (await db()).delete(STORE, id).catch(() => undefined);
    },
    async all() {
      const fromDb = durable ? ((await (await db()).getAll(STORE).catch(() => [])) as Serialized[]).map(deserialize) : [];
      const ids = new Set(fromDb.map((i) => i.id));
      return [...fromDb, ...[...memory.values()].filter((i) => !ids.has(i.id))];
    },
  };
}

/** Errors that retrying will not fix (e.g. a viewer account, or a file the rules refuse). */
function isPermanent(err: unknown): boolean {
  const code = (err as { code?: string })?.code ?? '';
  return /permission-denied|unauthorized|storage\/unauthorized|invalid-argument|not-found/.test(code);
}

export function backoffMs(attempts: number): number {
  return Math.min(5 * 60_000, 2_000 * 2 ** Math.max(0, attempts - 1));
}

export class UploadQueue {
  private listeners = new Set<(s: QueueSummary) => void>();
  private inflight: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private localUrls = new Map<string, string>();

  constructor(
    private backend: UploadBackend,
    private store: QueueStore = idbQueueStore(),
    private now: () => number = () => Date.now(),
  ) {}

  /** Save locally, then upload in the background. Returns the photo id. */
  async enqueue(target: PhotoTarget, img: ProcessedImage, mode: PhotoMode, id: string = crypto.randomUUID()): Promise<string> {
    const item: QueuedPhoto = {
      id,
      target,
      mode,
      original: img.original,
      contentType: img.contentType,
      preview: img.preview,
      thumb: img.thumb,
      width: img.width,
      height: img.height,
      createdAt: this.now(),
      attempts: 0,
      state: 'pending',
      error: null,
      nextTryAt: 0,
    };
    await this.store.put(item); // durable before anything else happens
    await this.emit();
    void this.kick();
    return id;
  }

  /**
   * Call once at app start: anything left mid-upload when the app closed goes
   * back to pending, then the queue runs and re-runs whenever the phone
   * comes back online.
   */
  async start(): Promise<void> {
    for (const i of await this.store.all()) {
      if (i.state === 'uploading') await this.store.put({ ...i, state: 'pending', nextTryAt: 0 });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => void this.kick());
    }
    await this.emit();
    await this.kick();
  }

  /**
   * Process everything that's due. Safe to call often (app start, reconnect,
   * every enqueue): concurrent callers share the same run and all resolve
   * when it finishes, so nothing is uploaded twice.
   */
  kick(): Promise<void> {
    this.inflight ??= this.drain().finally(() => {
      this.inflight = null;
      this.schedule();
    });
    return this.inflight;
  }

  private async drain(): Promise<void> {
    for (;;) {
      const due = (await this.store.all())
        .filter((i) => (i.state === 'pending' || i.state === 'failed') && i.nextTryAt <= this.now())
        .sort((a, b) => a.createdAt - b.createdAt);
      const next = due[0];
      if (!next) return;
      await this.process(next);
    }
  }

  /** Try a failed or blocked item again right now. */
  async retry(id: string): Promise<void> {
    const item = (await this.store.all()).find((i) => i.id === id);
    if (!item) return;
    await this.store.put({ ...item, state: 'pending', nextTryAt: 0, error: null });
    await this.emit();
    await this.kick();
  }

  /** Give up on a queued photo (it was never saved to the record). */
  async discard(id: string): Promise<void> {
    await this.store.delete(id);
    this.revoke(id);
    await this.emit();
  }

  async summary(): Promise<QueueSummary> {
    const all = await this.store.all();
    const count = (s: QueuedPhoto['state']) => all.filter((i) => i.state === s).length;
    const durable = 'isDurable' in this.store ? (this.store as DurableQueueStore).isDurable() : true;
    return {
      durable,
      pending: count('pending'),
      uploading: count('uploading'),
      failed: count('failed'),
      blocked: count('blocked'),
      items: all.map(({ id, target, state, error, attempts }) => ({ id, target, state, error, attempts })),
    };
  }

  subscribe(fn: (s: QueueSummary) => void): () => void {
    this.listeners.add(fn);
    void this.summary().then(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * A local URL for a photo that's still queued, so the screen can show it
   * immediately instead of the old photo. Null once it's uploaded.
   */
  async localPreviewFor(target: PhotoTarget): Promise<string | null> {
    const items = (await this.store.all())
      .filter((i) => i.target.kind === target.kind && i.target.docId === target.docId)
      .sort((a, b) => b.createdAt - a.createdAt);
    const item = items[0];
    if (!item) return null;
    const blob = item.thumb ?? item.preview ?? item.original;
    if (!this.localUrls.has(item.id) && typeof URL !== 'undefined' && URL.createObjectURL) {
      this.localUrls.set(item.id, URL.createObjectURL(blob));
    }
    return this.localUrls.get(item.id) ?? null;
  }

  private async process(item: QueuedPhoto): Promise<void> {
    await this.store.put({ ...item, state: 'uploading' });
    await this.emit();
    try {
      const folder = photoFolder(item.target, item.id);
      const originalPath = `${folder}/original.${extensionFor(item.contentType)}`;
      const previewPath = item.preview ? `${folder}/preview.jpg` : null;
      const thumbPath = item.thumb ? `${folder}/thumb.jpg` : null;

      await this.backend.upload(originalPath, item.original, item.contentType);
      if (item.preview && previewPath) await this.backend.upload(previewPath, item.preview, 'image/jpeg');
      if (item.thumb && thumbPath) await this.backend.upload(thumbPath, item.thumb, 'image/jpeg');

      await this.backend.commit(item, {
        id: item.id,
        original: originalPath,
        preview: previewPath,
        thumb: thumbPath,
        contentType: item.contentType,
        width: item.width,
        height: item.height,
        bytes: item.original.size,
        takenAt: new Date(item.createdAt).toISOString(),
      });

      await this.store.delete(item.id);
      this.revoke(item.id);
    } catch (err) {
      const attempts = item.attempts + 1;
      const permanent = isPermanent(err);
      await this.store.put({
        ...item,
        attempts,
        state: permanent ? 'blocked' : 'failed',
        error: (err as Error)?.message ?? String(err),
        nextTryAt: permanent ? Number.MAX_SAFE_INTEGER : this.now() + backoffMs(attempts),
      });
    }
    await this.emit();
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    void this.store.all().then((all) => {
      const waits = all.filter((i) => i.state === 'failed').map((i) => i.nextTryAt - this.now());
      if (!waits.length) return;
      this.timer = setTimeout(() => void this.kick(), Math.max(1_000, Math.min(...waits)));
    });
  }

  private revoke(id: string): void {
    const url = this.localUrls.get(id);
    if (url) URL.revokeObjectURL(url);
    this.localUrls.delete(id);
  }

  private async emit(): Promise<void> {
    if (!this.listeners.size) return;
    const s = await this.summary();
    this.listeners.forEach((fn) => fn(s));
  }
}
