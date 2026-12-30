import { arrayUnion, doc, getDoc, serverTimestamp, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { ref, uploadBytes, type FirebaseStorage } from 'firebase/storage';
import type { QueuedPhoto, StoredPhoto, UploadBackend } from './queue';

const COLLECTION = { product: 'products', location: 'locations', reserve: 'reserves', receipt: 'receipts' } as const;

/**
 * Uploads to Firebase Storage and points the record at the result.
 *  - products and totes have ONE current photo (R05, R11). The replaced photo
 *    is moved to a `replacedPhotos` list: a tote shows these as its layers
 *    (Dec 29); for products they stay hidden, as a safety net.
 *  - receipts and Designer's Reserve containers keep several (R01, reserve).
 * A tote's photo also resets its "photo still matches contents" tracking (R11a).
 */
export function firebaseBackend(db: Firestore, storage: FirebaseStorage): UploadBackend {
  return {
    async upload(path, blob, contentType) {
      await uploadBytes(ref(storage, path), blob, {
        contentType,
        // Each photo id is new, so files never change once written.
        cacheControl: 'private, max-age=31536000, immutable',
      });
    },

    async commit(item: QueuedPhoto, stored: StoredPhoto) {
      const target = doc(db, COLLECTION[item.target.kind], item.target.docId);

      if (item.mode === 'append') {
        const field = item.target.kind === 'receipt' ? 'files' : 'photos';
        await setDoc(target, { [field]: arrayUnion(stored), updatedAt: serverTimestamp() }, { merge: true });
        return;
      }

      const current = await getDoc(target);
      if (!current.exists()) throw Object.assign(new Error('The record for this photo no longer exists.'), { code: 'not-found' });
      const previous = current.get('photo') as StoredPhoto | undefined;
      const update: Record<string, unknown> = { photo: stored, updatedAt: serverTimestamp() };
      if (previous && previous.id !== stored.id) update.replacedPhotos = arrayUnion({ ...previous, replacedAt: stored.takenAt });
      if (item.target.kind === 'location') {
        update.photoConfirmedAt = stored.takenAt;
        update.changesSincePhoto = 0;
      }
      await updateDoc(target, update);
    },
  };
}
