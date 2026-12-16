import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backoffMs, idbQueueStore, UploadQueue, type QueueStore, type UploadBackend } from '../src/media/queue';
import { budgetScale, fitWithin, photoFolder, readingPixelsFor, readingSize, READING_BUDGET_BYTES } from '../src/media/sizing';
import type { ProcessedImage } from '../src/media/process';

const img = (type = 'image/jpeg'): ProcessedImage => ({
  original: new Blob(['ORIGINAL'], { type }),
  contentType: type,
  preview: type === 'application/pdf' ? null : new Blob(['P'], { type: 'image/jpeg' }),
  thumb: type === 'application/pdf' ? null : new Blob(['T'], { type: 'image/jpeg' }),
  width: 4032,
  height: 3024,
  note: null,
  ms: 1,
});

function memoryStore(): QueueStore {
  const m = new Map<string, any>();
  return {
    put: async (i) => void m.set(i.id, structuredClone({ ...i, original: i.original, preview: i.preview, thumb: i.thumb })),
    delete: async (id) => void m.delete(id),
    all: async () => [...m.values()],
  };
}

function fakeBackend(opts: { failUploads?: number; failWith?: string; failCommit?: number } = {}) {
  let uploadFails = opts.failUploads ?? 0;
  let commitFails = opts.failCommit ?? 0;
  const uploaded: string[] = [];
  const commits: any[] = [];
  const backend: UploadBackend = {
    upload: vi.fn(async (path: string) => {
      if (uploadFails > 0) {
        uploadFails--;
        throw Object.assign(new Error('Network went away'), { code: opts.failWith ?? 'storage/retry-limit-exceeded' });
      }
      uploaded.push(path);
    }),
    commit: vi.fn(async (_item, stored) => {
      if (commitFails > 0) {
        commitFails--;
        throw new Error('Offline');
      }
      commits.push(stored);
    }),
  };
  return { backend, uploaded, commits };
}

describe('sizing', () => {
  it('fits a 48 MP portrait photo inside 1600 px without distortion', () => {
    expect(fitWithin(6048, 8064, 1600)).toEqual({ width: 1200, height: 1600 });
  });
  it('never enlarges a small image', () => {
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });
  it('files receipts by year, month, date and retailer (R01)', () => {
    expect(photoFolder({ kind: 'receipt', docId: 'r1', receipt: { date: '2026-11-28', retailer: 'Hobby Lobby #312' } }, 'f1')).toBe(
      'receipts/2026/11/2026-11-28_hobby-lobby-312_r1/f1',
    );
    expect(photoFolder({ kind: 'receipt', docId: 'r2' }, 'f2')).toBe('receipts/undated/undated/undated_unknown_r2/f2');
  });
  it('keeps totes and products in their own areas', () => {
    expect(photoFolder({ kind: 'location', docId: 'tote-001' }, 'x')).toBe('locations/tote-001/x');
    expect(photoFolder({ kind: 'product', docId: 'p9' }, 'x')).toBe('products/p9/x');
  });
});

describe('upload queue', () => {
  let now = 1_000_000;
  const clock = () => now;
  beforeEach(() => {
    now = 1_000_000;
  });

  it('uploads original, preview and thumb, then points the record at them, then forgets the local copy', async () => {
    const { backend, uploaded, commits } = fakeBackend();
    const store = memoryStore();
    const q = new UploadQueue(backend, store, clock);
    const id = await q.enqueue({ kind: 'location', docId: 'tote-001' }, img(), 'replace');
    await q.kick();

    expect(uploaded).toEqual([
      `locations/tote-001/${id}/original.jpg`,
      `locations/tote-001/${id}/preview.jpg`,
      `locations/tote-001/${id}/thumb.jpg`,
    ]);
    expect(commits[0]).toMatchObject({ id, original: `locations/tote-001/${id}/original.jpg`, width: 4032, bytes: 8 });
    expect(await store.all()).toHaveLength(0);
  });

  it('the record is never touched when an upload fails; the photo waits and retries', async () => {
    const { backend, commits } = fakeBackend({ failUploads: 1 });
    const store = memoryStore();
    const q = new UploadQueue(backend, store, clock);
    await q.enqueue({ kind: 'location', docId: 'tote-002' }, img(), 'replace');
    await q.kick();

    expect(commits).toHaveLength(0);
    const [waiting] = await store.all();
    expect(waiting).toMatchObject({ state: 'failed', attempts: 1, nextTryAt: now + backoffMs(1) });

    await q.kick(); // not due yet: nothing happens
    expect(commits).toHaveLength(0);

    now += backoffMs(1);
    await q.kick();
    expect(commits).toHaveLength(1);
    expect(await store.all()).toHaveLength(0);
  });

  it('a failed pointer update keeps the photo queued and succeeds on retry', async () => {
    const { backend, commits } = fakeBackend({ failCommit: 1 });
    const store = memoryStore();
    const q = new UploadQueue(backend, store, clock);
    await q.enqueue({ kind: 'product', docId: 'p1' }, img(), 'replace');
    await q.kick();
    expect((await store.all())[0]?.state).toBe('failed');
    now += backoffMs(1);
    await q.kick();
    expect(commits).toHaveLength(1);
  });

  it('a permission problem is marked blocked and not hammered with retries', async () => {
    const { backend } = fakeBackend({ failUploads: 99, failWith: 'storage/unauthorized' });
    const store = memoryStore();
    const q = new UploadQueue(backend, store, clock);
    await q.enqueue({ kind: 'product', docId: 'p1' }, img(), 'replace');
    await q.kick();
    now += 10 * 60_000;
    await q.kick();
    expect(backend.upload).toHaveBeenCalledTimes(1);
    expect((await store.all())[0]?.state).toBe('blocked');
  });

  it('a photo left mid-upload when the app closed resumes on next start', async () => {
    const store = memoryStore();
    const first = new UploadQueue(fakeBackend({ failUploads: 99 }).backend, store, clock);
    const id = await first.enqueue({ kind: 'reserve', docId: 'bag-1' }, img(), 'append');
    // Simulate the app being closed while uploading.
    const [item] = await store.all();
    await store.put({ ...item!, state: 'uploading' });

    const { backend, commits } = fakeBackend();
    const second = new UploadQueue(backend, store, clock);
    await second.start();
    expect(commits.map((c) => c.id)).toEqual([id]);
  });

  it('a PDF receipt keeps only its original', async () => {
    const { backend, uploaded } = fakeBackend();
    const q = new UploadQueue(backend, memoryStore(), clock);
    const id = await q.enqueue({ kind: 'receipt', docId: 'r1', receipt: { date: '2026-12-01', retailer: 'Amazon' } }, img('application/pdf'), 'append');
    await q.kick();
    expect(uploaded).toEqual([`receipts/2026/12/2026-12-01_amazon_r1/${id}/original.pdf`]);
  });

  it('survives in real IndexedDB storage (what the phone uses)', async () => {
    const store = idbQueueStore();
    const q = new UploadQueue(fakeBackend({ failUploads: 99 }).backend, store, clock);
    const id = await q.enqueue({ kind: 'location', docId: 'tote-003' }, img(), 'replace');
    const reopened = idbQueueStore();
    const items = await reopened.all();
    expect(items.map((i) => i.id)).toContain(id);
    expect(items.find((i) => i.id === id)?.original).toBeInstanceOf(Blob);
  });
});

describe('reading size for receipts', () => {
  it('keeps a phone photo of a long receipt sharp: long edge 4096, about 12 MP at most', () => {
    expect(readingSize(3024, 4032)).toEqual({ width: 3024, height: 4032 }); // 12 MP iPhone photo: as is
    const big = readingSize(6048, 8064); // 48 MP
    expect(Math.max(big.width, big.height)).toBeLessThanOrEqual(4096);
    expect(big.width * big.height).toBeLessThanOrEqual(12_600_000);
    expect(readingSize(1000, 6000)).toEqual({ width: 683, height: 4096 }); // panorama of a very long receipt
    // Ten sections together: about 5 MP each; four or fewer stay at full size.
    expect(readingPixelsFor(4)).toBe(12_600_000);
    const ten = readingSize(3024, 4032, readingPixelsFor(10));
    expect(ten.width * ten.height).toBeLessThanOrEqual(5_040_000);
    expect(ten.width).toBeGreaterThan(1900);
  });
});

describe('reading request stays under Google’s 20 MB limit', () => {
  it('leaves photos alone when they fit, and shrinks them with margin when they don’t', () => {
    expect(budgetScale(5_000_000)).toBe(1);
    expect(budgetScale(READING_BUDGET_BYTES)).toBe(1);
    const k = budgetScale(30_000_000); // six full-size phone photos
    expect(k).toBeLessThan(READING_BUDGET_BYTES / 30_000_000);
    // base64 of the budget plus room for instructions is under 20 MB
    expect((READING_BUDGET_BYTES * 4) / 3).toBeLessThan(19_000_000);
  });
});
