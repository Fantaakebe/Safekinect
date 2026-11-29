import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import type { Account } from '@/lib/types';

type AuthState = {
  session: Session | null;
  /** The signed-in user's own account (null while loading or signed out). */
  account: Account | null;
  /** True until the stored session has been restored on launch. */
  initializing: boolean;
  accountError: string | null;
  refreshAccount: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(true);

  const userId = session?.user.id;

  const loadAccount = useCallback(async () => {
    const { data, error } = await supabase.rpc('get_my_account');
    if (error) {
      setAccountError('We couldn’t load your account. Please check your connection and try again.');
      return;
    }
    if (!data) {
      setAccountError('Your account is missing its profile. Please contact support.');
      return;
    }
    setAccountError(null);
    setAccount(data as Account);
  }, []);

  useEffect(() => {
    let currentUserId: string | undefined;

    const applySession = (next: Session | null) => {
      setSession(next);
      const nextUserId = next?.user.id;
      if (nextUserId === currentUserId) return;
      currentUserId = nextUserId;

      // Never show one user's account to the next person who signs in.
      setAccount(null);
      setAccountError(null);
      if (nextUserId) {
        // Deferred: Supabase deadlocks if its client is called inside the auth callback.
        setTimeout(() => {
          loadAccount().catch((e) => setAccountError(friendlyError(e)));
        }, 0);
      }
    };

    supabase.auth
      .getSession()
      .then(({ data }) => applySession(data.session))
      .catch(() => applySession(null))
      .finally(() => setInitializing(false));

    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => applySession(next));
    return () => listener.subscription.unsubscribe();
  }, [loadAccount]);

  const refreshAccount = useCallback(async () => {
    if (userId) await loadAccount();
  }, [userId, loadAccount]);

  const signOut = useCallback(async () => {
    // Clear local state even if the network call fails, so the user is never stuck signed in.
    await supabase.auth.signOut().catch(() => supabase.auth.signOut({ scope: 'local' }));
  }, []);

  const value = useMemo(
    () => ({ session, account, initializing, accountError, refreshAccount, signOut }),
    [session, account, initializing, accountError, refreshAccount, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
