import { router } from 'expo-router';
import { useState } from 'react';

import { Banner, Button, Field, Screen, Title } from '@/components/ui';
import { emailRedirectUrl } from '@/lib/authRedirect';
import { errorCode, friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { isValidEmail, normalizeEmail } from '@/lib/validation';

export default function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit() {
    setError(null);
    if (!isValidEmail(email) || !password) {
      setError('Please enter your email and password.');
      return;
    }

    setLoading(true);
    const cleanEmail = normalizeEmail(email);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
      if (signInError) throw signInError;
      // On success the auth listener updates the session and the router moves to home.
    } catch (e) {
      if (errorCode(e) === 'email_not_confirmed') {
        // Send a fresh confirmation link instead of dead-ending here.
        await supabase.auth
          .resend({ type: 'signup', email: cleanEmail, options: { emailRedirectTo: emailRedirectUrl() } })
          .catch(() => undefined);
        router.push({ pathname: '/verify-email', params: { email: cleanEmail, resent: '1' } });
      } else {
        setError(friendlyError(e));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen>
      <Title>Welcome back</Title>
      <Banner message={error} />
      <Field
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
      />
      <Field
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
      />
      <Button label="Sign in" onPress={onSubmit} loading={loading} />
      <Button label="New here? Create an account" variant="link" onPress={() => router.replace('/welcome')} />
    </Screen>
  );
}
