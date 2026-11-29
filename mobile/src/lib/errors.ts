import { isAuthError, isAuthRetryableFetchError } from '@supabase/supabase-js';

import { ApiError } from '@/lib/api';

const USER_FACING_SQLSTATE = 'SK400';

const FRIENDLY_AUTH_MESSAGES: Record<string, string> = {
  invalid_credentials: 'That email and password don’t match. Please try again.',
  email_not_confirmed: 'Please confirm your email first. We can send you a new code.',
  user_already_exists: 'An account with this email already exists. Try signing in instead.',
  email_exists: 'An account with this email already exists. Try signing in instead.',
  phone_exists: 'This phone number is already linked to another SafeKinect account.',
  weak_password: 'Please choose a stronger password (at least 8 characters, mixing letters and numbers).',
  otp_expired: 'That code is wrong or has expired. Check it, or ask for a new one.',
  over_email_send_rate_limit: 'Too many emails sent. Please wait a minute before asking for another code.',
  over_sms_send_rate_limit: 'Too many texts sent. Please wait a minute before asking for another code.',
  over_request_rate_limit: 'Too many attempts. Please wait a minute and try again.',
  sms_send_failed: 'We couldn’t text that number. Check it and try again.',
  phone_provider_disabled: 'Phone verification isn’t available right now. Please try again later.',
  signup_disabled: 'New sign-ups are paused right now. Please try again later.',
  user_banned: 'This account is paused while we review a report. Contact support if you think this is a mistake.',
  validation_failed: 'Some details look invalid. Please check them and try again.',
};

const GENERIC = 'Something went wrong. Please try again.';

/** Converts any thrown value into a message that's safe to show a user. */
export function friendlyError(error: unknown, fallback: string = GENERIC): string {
  if (error instanceof ApiError) return error.message;
  if (typeof error === 'object' && error !== null) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    // Our database functions raise SQLSTATE SK400 with a message written for users.
    if (code === USER_FACING_SQLSTATE && typeof message === 'string') return message;
    if (typeof message === 'string') {
      if (/maximum allowed size|payload too large/i.test(message)) return 'That file is too large. Please choose a smaller one.';
      if (/mime type|unsupported_type/i.test(message)) return 'That file type isn’t supported. Please use a photo (JPG or PNG) or a PDF.';
    }
  }
  if (isAuthRetryableFetchError(error)) {
    return 'Can’t reach SafeKinect. Check your internet connection and try again.';
  }
  if (isAuthError(error)) {
    if (error.code && FRIENDLY_AUTH_MESSAGES[error.code]) {
      return FRIENDLY_AUTH_MESSAGES[error.code];
    }
    // The sign-up trigger rejects missing role/name with a database error.
    if (/database error saving new user/i.test(error.message)) {
      return 'We couldn’t create your account. Please check your details and try again.';
    }
  }
  if (error instanceof TypeError && /network/i.test(error.message)) {
    return 'Can’t reach SafeKinect. Check your internet connection and try again.';
  }
  if (__DEV__) console.warn('Unhandled error:', error);
  return fallback;
}

export function errorCode(error: unknown): string | undefined {
  return isAuthError(error) ? error.code : undefined;
}
