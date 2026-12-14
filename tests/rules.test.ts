import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore';
import { ref, uploadBytes, getBytes } from 'firebase/storage';

const PROJECT = 'demo-amandas-inventory';
const EDITOR = 'amanda@example.com';
const VIEWER = 'michael@example.com';
const STRANGER = 'someone@example.com';

let env: RulesTestEnvironment;

function as(email: string, verified = true) {
  return env.authenticatedContext(email.replace(/\W/g, '-'), { email, email_verified: verified });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
    storage: { rules: readFileSync('storage.rules', 'utf8'), host: '127.0.0.1', port: 9199 },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'members', EDITOR), { role: 'editor', name: 'Amanda' });
    await setDoc(doc(db, 'members', VIEWER), { role: 'viewer', name: 'Michael' });
    await setDoc(doc(db, 'products', 'p1'), { name: 'Sunflower stem', ownedQty: 0, availableQty: 0 });
  });
});

describe('members collection', () => {
  it('lets a signed-in user read their own membership, even with different email casing', async () => {
    const ctx = env.authenticatedContext('x', { email: 'Amanda@Example.com', email_verified: true });
    await assertSucceeds(getDoc(doc(ctx.firestore(), 'members', EDITOR)));
  });

  it('lets a stranger check (and find no) membership for themselves', async () => {
    await assertSucceeds(getDoc(doc(as(STRANGER).firestore(), 'members', STRANGER)));
  });

  it('does not let a stranger read other members', async () => {
    await assertFails(getDoc(doc(as(STRANGER).firestore(), 'members', EDITOR)));
  });

  it('never allows membership writes from the app, even by the editor', async () => {
    await assertFails(setDoc(doc(as(EDITOR).firestore(), 'members', STRANGER), { role: 'editor' }));
    await assertFails(setDoc(doc(as(VIEWER).firestore(), 'members', VIEWER), { role: 'editor' }));
  });
});

describe('app data', () => {
  it('editor can read and write', async () => {
    const db = as(EDITOR).firestore();
    await assertSucceeds(getDoc(doc(db, 'products', 'p1')));
    await assertSucceeds(setDoc(doc(db, 'locations', 't1'), { code: '001', kind: 'tote' }));
    await assertSucceeds(setDoc(doc(db, 'receipts', 'r1', 'lines', 'l1'), { description: 'Ornaments 50pk' }));
    await assertSucceeds(deleteDoc(doc(db, 'locations', 't1')));
  });

  it('viewer can read but not write (Michael cannot change live data)', async () => {
    const db = as(VIEWER).firestore();
    await assertSucceeds(getDoc(doc(db, 'products', 'p1')));
    await assertFails(setDoc(doc(db, 'locations', 't2'), { code: '002' }));
    await assertFails(setDoc(doc(db, 'products', 'p1'), { name: 'changed', ownedQty: 0, availableQty: 0 }));
    await assertFails(deleteDoc(doc(db, 'products', 'p1')));
  });

  it('non-members and signed-out users get nothing', async () => {
    await assertFails(getDoc(doc(as(STRANGER).firestore(), 'products', 'p1')));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'products', 'p1')));
  });

  it('an unverified email is not trusted, even if it matches a member', async () => {
    await assertFails(getDoc(doc(as(EDITOR, false).firestore(), 'products', 'p1')));
  });

  it('collections outside the app model are denied', async () => {
    await assertFails(setDoc(doc(as(EDITOR).firestore(), 'random', 'x'), { a: 1 }));
  });
});

describe('storage', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

  it('editor can upload a receipt image and a PDF', async () => {
    const s = as(EDITOR).storage();
    await assertSucceeds(uploadBytes(ref(s, 'receipts/2026/12/r1/page-1.jpg'), jpeg, { contentType: 'image/jpeg' }));
    await assertSucceeds(uploadBytes(ref(s, 'receipts/2026/12/r1/order.pdf'), jpeg, { contentType: 'application/pdf' }));
  });

  it('rejects other file types', async () => {
    const s = as(EDITOR).storage();
    await assertFails(uploadBytes(ref(s, 'receipts/x.txt'), jpeg, { contentType: 'text/plain' }));
  });

  it('viewer can read but not upload', async () => {
    await assertSucceeds(
      uploadBytes(ref(as(EDITOR).storage(), 'products/p1/original.jpg'), jpeg, { contentType: 'image/jpeg' }),
    );
    const s = as(VIEWER).storage();
    await assertSucceeds(getBytes(ref(s, 'products/p1/original.jpg')));
    await assertFails(uploadBytes(ref(s, 'products/p1/other.jpg'), jpeg, { contentType: 'image/jpeg' }));
  });

  it('stranger cannot read', async () => {
    await assertSucceeds(
      uploadBytes(ref(as(EDITOR).storage(), 'products/p1/original.jpg'), jpeg, { contentType: 'image/jpeg' }),
    );
    await assertFails(getBytes(ref(as(STRANGER).storage(), 'products/p1/original.jpg')));
  });
});
