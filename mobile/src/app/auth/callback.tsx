import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator } from 'react-native';

import { Banner, Body, Button, colors, Screen, Title } from '@/components/ui';
import { AuthLinkError, completeSignInFromUrl } from '@/lib/authRedirect';
import { friendlyError } from '@/lib/errors';

/** Landing screen for the "Confirm your email" link. */
export default function AuthCallback() {
  const url = Linking.useLinkingURL();
  const handledUrl = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!url || handledUrl.current === url) return;
    handledUrl.current = url;

    completeSignInFromUrl(url)
      .then((signedIn) => {
        if (signedIn) {
          router.replace('/');
        } else {
          setError('That link didn’t include sign-in details. Please sign in with your email and password.');
        }
      })
      .catch((e) => setError(e instanceof AuthLinkError ? e.message : friendlyError(e)));
  }, [url]);

  if (error) {
    return (
      <Screen>
        <Title>Let’s try that again</Title>
        <Banner message={error} />
        <Button label="Go to sign in" onPress={() => router.replace('/sign-in')} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Title>Confirming your email…</Title>
      <Body muted>One moment.</Body>
      <ActivityIndicator color={colors.primary} />
    </Screen>
  );
}
