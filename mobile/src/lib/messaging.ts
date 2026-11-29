import type { Account } from '@/lib/types';

/** What the user can do about messaging. Mirrors can_message() in the database. */
export function messagingStatus(account: Account): string {
  if (account.can_message) return 'You’ve passed the checks needed to message your matches.';
  if (account.phone_verification_enabled && !account.phone_verified_at) {
    return 'Verify your phone number to message your matches. You can still browse and match.';
  }
  if (account.role === 'family') {
    return account.phone_verification_enabled
      ? 'To message sitters, verify your phone number or work email. You can still browse and match.'
      : 'To message sitters, verify your work email. Phone verification is coming soon. You can still browse and match.';
  }
  return 'Pass at least one safety check to message your matches. You can still browse and match.';
}
