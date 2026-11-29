import type { Account } from '@/lib/types';

/**
 * What the user can do about messaging. Mirrors can_message() in the database:
 * confirmed email PLUS one stronger check (phone, work email for families / .edu email for
 * sitters, or a video ID check). CPR and first aid don't count toward messaging.
 */
export function messagingStatus(account: Account): string {
  if (account.can_message) return 'You’ve passed the checks needed to message your matches.';
  const browse = 'You can still browse and match.';
  if (!account.email_verified_at) return `Confirm your email address to message your matches. ${browse}`;
  if (account.phone_verification_enabled && !account.phone_verified_at) {
    return `Verify your phone number to message your matches. ${browse}`;
  }
  const email = account.role === 'family' ? 'your work email' : 'your .edu email';
  const who = account.role === 'family' ? 'sitters' : 'families';
  return `To message ${who}, verify ${email} or complete a video ID check. ${browse}`;
}
