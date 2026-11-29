import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { friendlyError } from '@/lib/errors';
import { devLog, withTimeout } from '@/lib/async';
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
  /**
   * Forgets this device's sign-in no matter what state it's in (stale link, stuck refresh…).
   * Never waits on the network, so it always finishes.
   */
  resetSignIn: () => Promise<void>;
};

// Nothing on the startup path may wait forever: a stuck call shows a way out instead of a blank screen.
const SESSION_TIMEOUT_MS = 8_000;
const ACCOUNT_TIMEOUT_MS = 15_000;

const AuthContext = createContext<AuthState | null>(null);

// Set while the provider is mounted; marks the app signed out without waiting on Supabase.
let forceSignedOut: () => void = () => {};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(true);

  const userId = session?.user.id;

  const loadAccount = useCallback(async () => {
    devLog('auth', 'loading account');
    const { data, error } = await withTimeout(supabase.rpc('get_my_account'), ACCOUNT_TIMEOUT_MS).catch((e: unknown) => ({
      data: null,
      error: e,
    }));
    if (error) {
      devLog('auth', 'account failed to load', error);
      setAccountError('We couldn’t load your account. Please check your connection and try again.');
      return;
    }
    if (!data) {
      setAccountError('Your account is missing its profile. Please contact support.');
      return;
    }
    devLog('auth', 'account loaded', { role: (data as Account).role, complete: (data as Account).profile_complete });
    setAccountError(null);
    setAccount(data as Account);
  }, []);



  useEffect(() => {
    let currentUserId: string | undefined;

    const applySession = (next: Session | null) => {
      devLog('auth', next ? 'session present' : 'no session');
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

    forceSignedOut = () => applySession(null);

    withTimeout(supabase.auth.getSession(), SESSION_TIMEOUT_MS)
      .then(({ data }) => applySession(data.session))
      .catch((e: unknown) => {
        // Couldn't restore the saved session in time: start signed out rather than hang.
        devLog('auth', 'restoring session failed', e);
        applySession(null);
      })
      .finally(() => setInitializing(false));

    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      devLog('auth', `event ${event}`);
      applySession(next);
    });
    return () => {
      forceSignedOut = () => {};
      listener.subscription.unsubscribe();
    };
  }, [loadAccount]);

  const refreshAccount = useCallback(async () => {
    if (userId) await loadAccount();
  }, [userId, loadAccount]);

  const signOut = useCallback(async () => {
    // Clear local state even if the network call fails, so the user is never stuck signed in.
    await supabase.auth.signOut().catch(() => supabase.auth.signOut({ scope: 'local' }));
  }, []);

  const resetSignIn = useCallback(async () => {
    devLog('auth', 'resetting sign-in on this device');
    await withTimeout(supabase.auth.signOut({ scope: 'local' }), 3_000).catch(() => undefined);
    // Belt and braces: remove Supabase's saved session directly, in case signOut got stuck.
    const keys = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
    await AsyncStorage.multiRemove(keys.filter((k) => /^sb-.*-auth-token/.test(k))).catch(() => undefined);
    forceSignedOut();
  }, []);

  const value = useMemo(
    () => ({ session, account, initializing, accountError, refreshAccount, signOut, resetSignIn }),
    [session, account, initializing, accountError, refreshAccount, signOut, resetSignIn],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
