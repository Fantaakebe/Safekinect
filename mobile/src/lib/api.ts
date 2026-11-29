import Constants from 'expo-constants';

import { supabase } from '@/lib/supabase';

/** An error whose message is safe to show the user as-is. */
export class ApiError extends Error {}

/**
 * The FastAPI backend. Set EXPO_PUBLIC_API_URL to override. In development it
 * defaults to port 8000 on the same computer that's running Expo, so a phone
 * on the same Wi-Fi can reach it.
 */
function apiBaseUrl(): string | null {
  const explicit = process.env.EXPO_PUBLIC_API_URL;
  if (explicit) return explicit.replace(/\/$/, '');
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return host ? `http://${host}:8000` : null;
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const base = apiBaseUrl();
  if (!base) throw new ApiError('SafeKinect’s server address isn’t set up yet. Please try again later.');

  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new ApiError('Please sign in again.');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    throw new ApiError(
      __DEV__
        ? 'Can’t reach the SafeKinect backend. Make sure it’s running (see README) and your phone is on the same Wi-Fi.'
        : 'Can’t reach SafeKinect. Check your internet connection and try again.',
    );
  } finally {
    clearTimeout(timer);
  }

  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = json && typeof json.detail === 'string' ? json.detail : null;
    throw new ApiError(detail ?? 'Something went wrong. Please try again.');
  }
  return json as T;
}
