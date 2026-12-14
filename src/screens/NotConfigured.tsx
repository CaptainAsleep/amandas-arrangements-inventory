import { Gate } from './Gate';

export function NotConfigured() {
  return (
    <Gate>
      <h2>Not connected yet</h2>
      <p className="muted">
        This build has no Firebase settings. For local work run <code>npm run emulators</code> and{' '}
        <code>npm run dev:emulator</code>, or add the <code>VITE_FIREBASE_*</code> values described in the README.
      </p>
    </Gate>
  );
}
