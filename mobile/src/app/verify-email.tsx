import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { Banner, Body, Button, Screen, Title } from '@/components/ui';
import { emailRedirectUrl } from '@/lib/authRedirect';
import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';

export default function VerifyEmail() {
  const { email, resent } = useLocalSearchParams<{ email?: string; resent?: string }>();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    resent ? 'Your email isn’t confirmed yet, so we sent you a new confirmation link.' : null,
  );
  const [resending, setResending] = useState(false);

  async function onResend() {
    if (!email) return;
    setError(null);
    setNotice(null);
    setResending(true);
    try {
      const { error: resendError } = await supabase.auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: emailRedirectUrl() },
      });
      if (resendError) throw resendError;
      setNotice('We sent a new link. It can take a minute to arrive — check your spam folder too.');
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setResending(false);
    }
  }

  return (
    <Screen>
      <Title>Check your email</Title>
      <Body muted>
        {email
          ? `If ${email} is new to SafeKinect, we sent it a confirmation link.`
          : 'We sent you a confirmation link.'}{' '}
        Open it on this phone and you’ll be signed in automatically.
      </Body>
      <Body muted>Opened it on a different device? Your email is still confirmed — just sign in here.</Body>

      <Banner message={error} />
      <Banner message={notice} tone="success" />

      <Button label="I’ve confirmed — sign in" onPress={() => router.replace('/sign-in')} />
      {email ? <Button label="Send a new link" variant="secondary" onPress={onResend} loading={resending} /> : null}
    </Screen>
  );
}
