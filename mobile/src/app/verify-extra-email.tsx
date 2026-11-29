import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { Banner, Body, Button, Field, Screen, Title } from '@/components/ui';
import { apiPost } from '@/lib/api';
import { friendlyError } from '@/lib/errors';
import { isValidEmail, isValidOtp, normalizeEmail, OTP_LENGTH } from '@/lib/validation';
import { useAuth } from '@/providers/AuthProvider';

const COPY = {
  edu: {
    title: 'Verify your .edu email',
    intro: 'Current students can add a “.edu email” badge. Your school email stays private — others only see the badge.',
    label: 'School email',
    placeholder: 'you@northeastern.edu',
  },
  work: {
    title: 'Verify your work email',
    intro: 'Adds a “Work email” badge so sitters know you’re who you say you are. Your email stays private.',
    label: 'Work email',
    placeholder: 'you@company.com',
  },
} as const;

export default function VerifyExtraEmail() {
  const params = useLocalSearchParams<{ kind?: string }>();
  const kind = params.kind === 'work' ? 'work' : 'edu';
  const copy = COPY[kind];
  const { refreshAccount } = useAuth();

  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function sendCode() {
    setError(null);
    setNotice(null);
    if (!isValidEmail(email)) {
      setError('Please enter a valid email address.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiPost<{ message: string }>('/verifications/email/start', { kind, email: normalizeEmail(email) });
      setSent(true);
      setNotice(
        __DEV__ ? `${res.message} (Development: the code is printed in the backend terminal.)` : res.message,
      );
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  }

  async function confirm() {
    setError(null);
    if (!isValidOtp(code)) {
      setError(`Enter the ${OTP_LENGTH}-digit code from the email.`);
      return;
    }
    setLoading(true);
    try {
      await apiPost('/verifications/email/confirm', { kind, code: code.trim() });
      await refreshAccount();
      router.back();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen>
      <Title>{copy.title}</Title>
      <Body muted>{copy.intro}</Body>
      <Banner message={error} />
      <Banner message={notice} tone="success" />

      {!sent ? (
        <>
          <Field
            label={copy.label}
            placeholder={copy.placeholder}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="email"
          />
          <Button label="Email me a code" onPress={sendCode} loading={loading} />
        </>
      ) : (
        <>
          <Field
            label="Code"
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, OTP_LENGTH))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={OTP_LENGTH}
          />
          <Button label="Verify" onPress={confirm} loading={loading} />
          <Button label="Send a new code" variant="secondary" onPress={sendCode} disabled={loading} />
          <Button
            label="Use a different email"
            variant="link"
            onPress={() => {
              setSent(false);
              setCode('');
              setNotice(null);
              setError(null);
            }}
          />
        </>
      )}
    </Screen>
  );
}
