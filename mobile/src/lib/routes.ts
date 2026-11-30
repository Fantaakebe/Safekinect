import type { Session } from '@supabase/supabase-js';
import type { Href } from 'expo-router';

import type { Account } from '@/lib/types';

/**
 * The one screen a user in this state should land on. Every blocked route and the email-link screen
 * redirect here explicitly. Leaving it to Expo Router's automatic fallback could pick the email-link
 * screen itself, which redirected back to a blocked route, forever (a blank screen on the phone).
 */
export function homeFor(session: Session | null, account: Account | null): Href {
  if (!session) return '/welcome';
  if (!account) return '/loading';
  // Admins are staff, not families or sitters: they use only the Admin tab and My profile.
  if (account.is_admin) return '/admin';
  if (!account.profile_complete) return '/profile/setup';
  return '/';
}
