import { useState } from 'react';
import { ActivityIndicator } from 'react-native';

import { Banner, Body, Button, Screen } from '@/components/ui';
import { colors } from '@/theme';
import { useAuth } from '@/providers/AuthProvider';

/** Shown right after sign-in while the account loads, or if it fails to load. */
export default function Loading() {
  const { accountError, refreshAccount, resetSignIn } = useAuth();
  const [retrying, setRetrying] = useState(false);

  if (!accountError) {
    return (
      <Screen>
        <ActivityIndicator color={colors.primary} size="large" style={{ marginTop: 64 }} />
        <Body muted>Loading your account…</Body>
        <Button label="Back to sign in" variant="link" onPress={resetSignIn} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Banner message={accountError} />
      <Button
        label="Try again"
        loading={retrying}
        onPress={async () => {
          setRetrying(true);
          await refreshAccount();
          setRetrying(false);
        }}
      />
      <Button label="Back to sign in" variant="link" onPress={resetSignIn} />
    </Screen>
  );
}
