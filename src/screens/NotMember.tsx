import { useAuth } from '../lib/auth';
import { Gate } from './Gate';

export function NotMember({ email }: { email: string | null }) {
  const { signOut } = useAuth();
  return (
    <Gate>
      <h2>This account isn’t on the list</h2>
      <p className="muted">
        {email ? (
          <>
            You’re signed in as <strong>{email}</strong>, which doesn’t have access to this inventory.
          </>
        ) : (
          'This account has no email address, so it can’t be matched to an invitation.'
        )}
      </p>
      <div className="gate__actions">
        <button className="btn btn--quiet" onClick={signOut}>
          Use a different account
        </button>
      </div>
    </Gate>
  );
}
