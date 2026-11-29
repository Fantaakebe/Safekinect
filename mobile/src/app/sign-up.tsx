import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { Banner, Body, Button, Field, Screen, Title } from '@/components/ui';
import { emailRedirectUrl } from '@/lib/authRedirect';
import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import type { UserRole } from '@/lib/types';
import { isValidEmail, MIN_PASSWORD_LENGTH, normalizeEmail } from '@/lib/validation';

type FieldErrors = Partial<Record<'name' | 'email' | 'password', string>>;

export default function SignUp() {
  const params = useLocalSearchParams<{ role?: string }>();
  const role: UserRole | null = params.role === 'family' || params.role === 'sitter' ? params.role : null;

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!role) {
    return (
      <Screen>
        <Title>Choose how you’re joining</Title>
        <Body muted>Please go back and pick whether you’re a family or a sitter.</Body>
        <Button label="Back" onPress={() => router.replace('/welcome')} />
      </Screen>
    );
  }

  function validate(): boolean {
    const next: FieldErrors = {};
    if (!name.trim()) next.name = 'Please enter your name.';
    if (!isValidEmail(email)) next.email = 'Please enter a valid email address.';
    if (password.length < MIN_PASSWORD_LENGTH) {
      next.password = `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
    }
    setFieldErrors(next);
    return Object.keys(next).length === 0;
  }

  async function onSubmit() {
    setError(null);
    if (!validate()) return;

    setLoading(true);
    try {
      const cleanEmail = normalizeEmail(email);
      const { error: signUpError } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: { data: { role, full_name: name.trim() }, emailRedirectTo: emailRedirectUrl() },
      });
      if (signUpError) throw signUpError;
      router.push({ pathname: '/verify-email', params: { email: cleanEmail } });
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen>
      <Title>{role === 'family' ? 'Create a family account' : 'Create a sitter account'}</Title>
      <Body muted>Your email and phone number are never shown to anyone, even after you match.</Body>

      <Banner message={error} />

      <Field
        label={role === 'family' ? 'Your name (parent or guardian)' : 'Your name'}
        value={name}
        onChangeText={setName}
        autoComplete="name"
        textContentType="name"
        error={fieldErrors.name}
      />
      <Field
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        error={fieldErrors.email}
      />
      <Field
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        error={fieldErrors.password}
      />

      <Button label="Create account" onPress={onSubmit} loading={loading} />
      <Button label="I already have an account" variant="link" onPress={() => router.replace('/sign-in')} />
    </Screen>
  );
}
