import { useFonts } from 'expo-font';
import { Stack, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Text } from '@/components/Text';
import { colors, fontAssets, fonts } from '@/theme';
import { devLog } from '@/lib/async';
import { homeFor } from '@/lib/routes';
import { AuthProvider, useAuth } from '@/providers/AuthProvider';

// Keep the native splash screen up until the fonts are ready, so nothing shows in the default font first.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

function RootNavigator() {
  const { session, account, initializing } = useAuth();
  const pathname = usePathname();

  const signedIn = !!session;
  const loaded = signedIn && !!account;
  // Admins don't need a family or sitter profile to reach the Admin tab.
  const complete = loaded && (!!account?.profile_complete || !!account?.is_admin);

  // Development only: one line per change in the Expo terminal, to debug navigation.
  useEffect(() => {
    devLog('nav', `${pathname} · ${initializing ? 'starting' : `signedIn=${signedIn} loaded=${loaded} complete=${complete}`}`);
  }, [pathname, initializing, signedIn, loaded, complete]);

  if (initializing) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} size="large" />
        <Text style={{ color: colors.muted, fontSize: 15 }}>Starting SafeKinect…</Text>
      </View>
    );
  }

  // Where blocked routes go. Always explicit, never Expo Router's automatic pick.
  const home = homeFor(session, account);
  const withHeader = (title: string) => ({ headerShown: true, title, headerBackTitle: 'Back' });

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.primary,
        headerTitleStyle: { color: colors.text, fontFamily: fonts.heading },
        headerBackTitleStyle: { fontFamily: fonts.body },
      }}
    >
      <Stack.Protected guard={!signedIn} redirectTo={home}>
        <Stack.Screen name="welcome" />
        <Stack.Screen name="sign-up" />
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="verify-email" />
      </Stack.Protected>

      {/* Signed in, account still loading (or failed to load). */}
      <Stack.Protected guard={signedIn && !loaded} redirectTo={home}>
        <Stack.Screen name="loading" />
      </Stack.Protected>

      {/* Signed in, profile not finished yet. */}
      <Stack.Protected guard={loaded && !complete} redirectTo={home}>
        <Stack.Screen name="profile/setup" />
      </Stack.Protected>

      <Stack.Protected guard={complete} redirectTo={home}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="profile/edit" options={withHeader('Edit profile')} />
        <Stack.Screen name="profile/[id]" options={withHeader('Profile')} />
        <Stack.Screen name="verify-extra-email" options={withHeader('Verify email')} />
        <Stack.Screen name="certifications" options={withHeader('Certifications')} />
        <Stack.Screen name="verify-phone" options={{ presentation: 'modal' }} />
        <Stack.Screen name="filters" options={{ ...withHeader('Filters'), presentation: 'modal' }} />
        <Stack.Screen name="match" options={{ presentation: 'modal' }} />
        <Stack.Screen name="chat/[matchId]" options={withHeader('Chat')} />
        <Stack.Screen name="report" options={{ presentation: 'modal' }} />
        <Stack.Screen name="review" options={{ presentation: 'modal' }} />
      </Stack.Protected>

      {/* Reachable signed in or out: the email confirmation link lands here. */}
      <Stack.Screen name="auth/callback" />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(fontAssets);
  // If the fonts can't load, carry on with the system font rather than a stuck splash screen.
  const ready = fontsLoaded || !!fontError;

  useEffect(() => {
    if (fontError) devLog('fonts', `couldn't load fonts, using the system font: ${fontError.message}`);
    if (ready) SplashScreen.hideAsync().catch(() => undefined);
  }, [ready, fontError]);

  if (!ready) return null;
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
