import { useState } from 'react';
import { ActivityIndicator } from 'react-native';

import { Banner, Button, colors, Screen } from '@/components/ui';
import { useAuth } from '@/providers/AuthProvider';

/** Shown right after sign-in while the account loads, or if it fails to load. */
export default function Loading() {
  const { accountError, refreshAccount, signOut } = useAuth();
  const [retrying, setRetrying] = useState(false);

  if (!accountError) {
    return (
      <Screen>
        <ActivityIndicator color={colors.primary} style={{ marginTop: 64 }} />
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
      <Button label="Sign out" variant="link" onPress={signOut} />
    </Screen>
  );
}
