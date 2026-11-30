import type { Account } from '@/lib/types';

/**
 * Mirrors can_message() in the database: confirmed email PLUS one stronger check.
 *   Families: phone, work email, or video ID check.
 *   Sitters:  phone, .edu email, or video ID check.
 * CPR and first aid are badges only; they don't unlock messaging.
 */

/** Who the user would be messaging, and which email check counts for their role. */
function roleWords(account: Account) {
  return account.role === 'family'
    ? { who: 'sitters', email: 'work email' }
    : { who: 'families', email: '.edu email' };
}

/** One-sentence summary of where the user stands with messaging. */
export function messagingStatus(account: Account): string {
  if (account.suspended) {
    return 'Your account is on hold while we review a report, so you can’t send messages right now. We’ll be in touch by email.';
  }
  if (account.can_message) return 'You’ve passed the checks needed to message your matches.';
  const { who, email } = roleWords(account);
  const browse = 'You can still browse and match.';
  if (!account.email_verified_at) return `Confirm your email address to message ${who}. ${browse}`;
  if (account.phone_verification_enabled && !account.phone_verified_at) {
    return `Verify your phone number to message ${who}. ${browse}`;
  }
  return `To message ${who}, pass one of these checks: phone, ${email}, or video ID check. ${browse}`;
}

export type UnlockCheck = { label: string; done: boolean; note?: string };

/**
 * The checks that would unlock messaging for this user, any ONE of which is enough.
 * Null when a specific step is required instead (confirming email, or a phone once phone checks are on).
 */
export function unlockChecks(account: Account): UnlockCheck[] | null {
  if (account.suspended || !account.email_verified_at) return null;
  if (account.phone_verification_enabled && !account.phone_verified_at) return null;
  const isFamily = account.role === 'family';
  return [
    {
      label: 'Phone number',
      done: !!account.phone_verified_at,
      note: account.phone_verification_enabled ? undefined : 'Coming soon',
    },
    isFamily
      ? { label: 'Work email', done: !!account.work_email_verified_at, note: 'Confirms where you work' }
      : { label: '.edu email', done: !!account.edu_verified_at, note: 'For current students' },
    {
      label: 'Video ID check',
      done: !!account.video_id_verified_at,
      note: account.video_id_requested_at ? 'Requested, we’ll email you' : 'A short video call with the SafeKinect team',
    },
  ];
}
