import { router } from 'expo-router';
import { useState } from 'react';

import { Banner, Body, Button, Field, Screen, Title } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { isValidOtp, OTP_LENGTH, toE164 } from '@/lib/validation';
import { useAuth } from '@/providers/AuthProvider';

export default function VerifyPhone() {
  const { refreshAccount } = useAuth();
  const [phoneInput, setPhoneInput] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function sendCode(phone: string, isResend: boolean) {
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      // Adding a phone to an existing account texts a 'phone_change' code.
      const { error: sendError } = isResend
        ? await supabase.auth.resend({ type: 'phone_change', phone })
        : await supabase.auth.updateUser({ phone });
      if (sendError) throw sendError;
      setSentTo(phone);
      if (isResend) setNotice('We texted you a new code.');
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  }

  async function onSend() {
    const phone = toE164(phoneInput);
    if (!phone) {
      setError('Please enter a valid phone number, like (617) 555-0123.');
      return;
    }
    await sendCode(phone, false);
  }

  async function onVerify() {
    setError(null);
    setNotice(null);
    if (!sentTo) return;
    if (!isValidOtp(code)) {
      setError(`Enter the ${OTP_LENGTH}-digit code we texted you.`);
      return;
    }
    setLoading(true);
    try {
      const { error: verifyError } = await supabase.auth.verifyOtp({
        phone: sentTo,
        token: code.trim(),
        type: 'phone_change',
      });
      if (verifyError) throw verifyError;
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
      <Title>Verify your phone</Title>
      <Body muted>
        We’ll text you a code. Your number stays private — other people only see a “Phone verified” badge.
      </Body>

      <Banner message={error} />
      <Banner message={notice} tone="success" />

      {!sentTo ? (
        <>
          <Field
            label="Mobile number"
            value={phoneInput}
            onChangeText={setPhoneInput}
            keyboardType="phone-pad"
            autoComplete="tel"
            textContentType="telephoneNumber"
            placeholder="(617) 555-0123"
          />
          <Button label="Text me a code" onPress={onSend} loading={loading} />
        </>
      ) : (
        <>
          <Body>Enter the code we sent to {sentTo}.</Body>
          <Field
            label="Code"
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, OTP_LENGTH))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={OTP_LENGTH}
          />
          <Button label="Verify phone" onPress={onVerify} loading={loading} />
          <Button label="Send a new code" variant="secondary" onPress={() => sendCode(sentTo, true)} disabled={loading} />
          <Button
            label="Use a different number"
            variant="link"
            onPress={() => {
              setSentTo(null);
              setCode('');
              setError(null);
              setNotice(null);
            }}
          />
        </>
      )}

      <Button label="Not now" variant="link" onPress={() => router.back()} />
    </Screen>
  );
}
