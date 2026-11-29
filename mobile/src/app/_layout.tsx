import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { colors } from '@/components/ui';
import { AuthProvider, useAuth } from '@/providers/AuthProvider';

function RootNavigator() {
  const { session, account, initializing } = useAuth();

  if (initializing) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  const signedIn = !!session;
  const loaded = signedIn && !!account;
  const complete = loaded && account.profile_complete;

  const withHeader = (title: string) => ({ headerShown: true, title, headerBackTitle: 'Back' });

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="welcome" />
        <Stack.Screen name="sign-up" />
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="verify-email" />
      </Stack.Protected>

      {/* Signed in, account still loading (or failed to load). */}
      <Stack.Protected guard={signedIn && !loaded}>
        <Stack.Screen name="loading" />
      </Stack.Protected>

      {/* Signed in, profile not finished yet. */}
      <Stack.Protected guard={loaded && !complete}>
        <Stack.Screen name="profile/setup" />
      </Stack.Protected>

      <Stack.Protected guard={complete}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="profile/edit" options={withHeader('Edit profile')} />
        <Stack.Screen name="profile/[id]" options={withHeader('Profile')} />
        <Stack.Screen name="verify-extra-email" options={withHeader('Verify email')} />
        <Stack.Screen name="certifications" options={withHeader('Certifications')} />
        <Stack.Screen name="verify-phone" options={{ presentation: 'modal' }} />
        <Stack.Screen name="filters" options={{ ...withHeader('Filters'), presentation: 'modal' }} />
        <Stack.Screen name="match" options={{ presentation: 'modal' }} />
      </Stack.Protected>

      {/* Reachable signed in or out: the email confirmation link lands here. */}
      <Stack.Screen name="auth/callback" />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
