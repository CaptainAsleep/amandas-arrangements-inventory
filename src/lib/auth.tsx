import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as fbSignOut,
  type User,
} from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { getFirebase } from './firebase';
import { MEMBERS, isRole, memberKey, type Member } from './members';

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'notMember'; user: User }
  | { status: 'member'; user: User; member: Member };

interface AuthContextValue {
  state: AuthState;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  canEdit: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const fb = getFirebase();

  useEffect(() => {
    if (!fb) return;
    let unsubMember: (() => void) | undefined;

    const unsubAuth = onAuthStateChanged(fb.auth, (user) => {
      unsubMember?.();
      unsubMember = undefined;

      if (!user) {
        setState({ status: 'signedOut' });
        return;
      }
      if (!user.email) {
        setState({ status: 'notMember', user });
        return;
      }

      const email = memberKey(user.email);
      setState({ status: 'loading' });
      unsubMember = onSnapshot(
        doc(fb.db, MEMBERS, email),
        (snap) => {
          const role = snap.get('role');
          if (snap.exists() && isRole(role)) {
            setState({
              status: 'member',
              user,
              member: { email, role, name: snap.get('name') ?? undefined },
            });
          } else {
            setState({ status: 'notMember', user });
          }
        },
        // A permission error here means the rules refused the read: not a member.
        () => setState({ status: 'notMember', user }),
      );
    });

    return () => {
      unsubMember?.();
      unsubAuth();
    };
  }, [fb]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      canEdit: state.status === 'member' && state.member.role === 'editor',
      async signIn() {
        if (!fb) return;
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        try {
          await signInWithPopup(fb.auth, provider);
        } catch (err) {
          // Installed iOS home-screen apps can block popups; fall back to redirect.
          const code = (err as { code?: string }).code;
          if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
            await signInWithRedirect(fb.auth, provider);
          } else if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
            throw err;
          }
        }
      },
      async signOut() {
        if (fb) await fbSignOut(fb.auth);
      },
    }),
    [state, fb],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** The signed-in editor as the stock operations need it, or null for viewers. */
export function useActor(): { email: string } | null {
  const { state, canEdit } = useAuth();
  if (!canEdit || state.status !== 'member') return null;
  return { email: state.member.email };
}
