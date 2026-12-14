/**
 * Runtime environment, resolved from Vite env vars at build time.
 * `appEnv` is shown in the header on anything that is not prod, so
 * dummy data and Amanda's live data can never be confused.
 */
export type AppEnv = 'prod' | 'dev' | 'emulator';

const raw = import.meta.env;

export const useEmulator = raw.VITE_USE_EMULATOR === 'true';

export const appEnv: AppEnv = useEmulator
  ? 'emulator'
  : raw.VITE_APP_ENV === 'prod'
    ? 'prod'
    : 'dev';

export const firebaseConfig = {
  apiKey: raw.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: raw.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: raw.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: raw.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: raw.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: raw.VITE_FIREBASE_APP_ID as string | undefined,
};

/** True when enough config exists to start Firebase. */
export const isConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.authDomain,
);
