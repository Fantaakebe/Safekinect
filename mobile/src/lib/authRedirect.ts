import * as Linking from 'expo-linking';

import { supabase } from '@/lib/supabase';

/**
 * Where the email confirmation link sends people back to.
 * Expo Go:     exp://<your-computer-ip>:8081/--/auth/callback
 * Dev/release: safekinect://auth/callback
 * Both must be allowed under Supabase → Authentication → URL Configuration → Redirect URLs.
 */
export function emailRedirectUrl(): string {
  return Linking.createURL('auth/callback');
}

export class AuthLinkError extends Error {
  constructor(
    message: string,
    readonly expired: boolean,
  ) {
    super(message);
  }
}

/** Reads params from both the query string and the #fragment (Supabase uses the fragment). */
function readParams(url: string): URLSearchParams {
  const params = new URLSearchParams();
  const [beforeHash, hash = ''] = url.split('#');
  const query = beforeHash.includes('?') ? beforeHash.slice(beforeHash.indexOf('?') + 1) : '';
  for (const part of [query, hash]) {
    new URLSearchParams(part).forEach((value, key) => params.set(key, value));
  }
  return params;
}

/** True if the URL carries sign-in data or a sign-in error from Supabase. */
export function hasAuthParams(url: string): boolean {
  const params = readParams(url);
  return ['access_token', 'code', 'error', 'error_code'].some((k) => params.has(k));
}

/**
 * Signs the user in from a confirmation-link redirect.
 * Returns false if the URL carries no auth data (e.g. a plain app open).
 */
export async function completeSignInFromUrl(url: string): Promise<boolean> {
  const params = readParams(url);

  const errorCode = params.get('error_code') ?? params.get('error');
  if (errorCode) {
    const expired = errorCode === 'otp_expired' || /expired|invalid/i.test(params.get('error_description') ?? '');
    throw new AuthLinkError(
      expired
        ? 'This confirmation link has expired or was already used. Sign in and we’ll email you a new one.'
        : 'We couldn’t confirm your email from that link. Please sign in to try again.',
      expired,
    );
  }

  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (accessToken && refreshToken) {
    const { error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    if (error) throw error;
    return true;
  }

  // PKCE-style redirect (?code=...), in case the project switches flow type later.
  const code = params.get('code');
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) throw error;
    return true;
  }

  return false;
}
