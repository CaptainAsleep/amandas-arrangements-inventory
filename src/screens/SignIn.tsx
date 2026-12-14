import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { appEnv } from '../lib/env';
import { Gate } from './Gate';

export function SignIn() {
  const { signIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handle() {
    setError(null);
    setBusy(true);
    try {
      await signIn();
    } catch {
      setError('Sign-in didn’t complete. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Gate>
      <p className="eyebrow">Collection Inventory</p>
      <hr className="gate__rule" />
      <p className="muted">Private access, by invitation.</p>
      {appEnv !== 'prod' && (
        <p>
          <span className="env-badge">{appEnv === 'emulator' ? 'Local' : 'Test data'}</span>
        </p>
      )}
      <div className="gate__actions">
        <button className="btn" onClick={handle} disabled={busy}>
          {busy ? 'Opening Google…' : 'Sign in with Google'}
        </button>
      </div>
      {error && (
        <p role="alert" style={{ color: 'var(--danger)', marginTop: '1rem' }}>
          {error}
        </p>
      )}
    </Gate>
  );
}
