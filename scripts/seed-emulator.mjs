// Seeds the LOCAL emulator with two members so you can sign in.
// Never touches a real project: it refuses to run without the emulator host.
//
//   npm run emulators          (in one terminal)
//   npm run seed:emulator      (in another)
//
// In the emulator's Google sign-in popup choose "Add new account" and use
// one of the emails below.
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
if (!process.env.FIRESTORE_EMULATOR_HOST.startsWith('127.0.0.1') && !process.env.FIRESTORE_EMULATOR_HOST.startsWith('localhost')) {
  console.error('Refusing to seed: FIRESTORE_EMULATOR_HOST is not local.');
  process.exit(1);
}

initializeApp({ projectId: 'demo-amandas-inventory' });
const db = getFirestore();

const members = [
  { email: 'amanda@example.com', role: 'editor', name: 'Amanda (local)' },
  { email: 'michael@example.com', role: 'viewer', name: 'Michael (local)' },
];

for (const m of members) {
  await db.doc(`members/${m.email}`).set({ role: m.role, name: m.name });
  console.log(`  ${m.role.padEnd(6)}  ${m.email}`);
}
console.log('Seeded local members.');
