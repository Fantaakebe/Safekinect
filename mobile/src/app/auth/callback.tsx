import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import { Redirect } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator } from 'react-native';

import { Banner, Body, Button, Screen, Title } from '@/components/ui';
import { colors } from '@/theme';
import { AuthLinkError, completeSignInFromUrl, hasAuthParams } from '@/lib/authRedirect';
import { devLog, withTimeout } from '@/lib/async';
import { friendlyError } from '@/lib/errors';
import { homeFor } from '@/lib/routes';
import { useAuth } from '@/providers/AuthProvider';

const CONFIRM_TIMEOUT_MS = 10_000;
// Expo Go reopens the last link after a restart, so remember links we've already used.
const HANDLED_KEY = 'auth-callback:handled-url';

const TIMED_OUT =
  'Confirming is taking too long. If you’ve already confirmed your email, just sign in with your email and password.';

/**
 * checking   – deciding whether this is a fresh confirmation link
 * confirming – signing in from the link
 * done       – nothing more to do here; go wherever the app's sign-in state says
 * leaving    – "Back to sign in": clearing any half-finished session first
 */
type Phase = 'checking' | 'confirming' | 'done' | 'leaving';

/** Landing screen for the "Confirm your email" link. */
export default function AuthCallback() {
  const { session, account, resetSignIn } = useAuth();
  const url = Linking.useLinkingURL();
  const started = useRef(false);
  const [phase, setPhase] = useState<Phase>('checking');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    (async () => {
      // Opened without a fresh confirmation link (e.g. Expo Go restarting on this screen): move on.
      const previous = await AsyncStorage.getItem(HANDLED_KEY).catch(() => null);
      const fresh = !!url && hasAuthParams(url) && previous !== url;
      devLog('callback', fresh ? 'confirming from link' : 'no fresh link, moving on');
      if (!url || !fresh) {
        setPhase('done');
        return;
      }
      await AsyncStorage.setItem(HANDLED_KEY, url).catch(() => undefined);
      setPhase('confirming');

      try {
        await withTimeout(completeSignInFromUrl(url), CONFIRM_TIMEOUT_MS);
        setPhase('done');
      } catch (e) {
        devLog('callback', 'confirming failed', e);
        if (e instanceof AuthLinkError) setError(e.message);
        else if (e instanceof Error && e.message === 'timeout') setError(TIMED_OUT);
        else setError(friendlyError(e, 'We couldn’t confirm your email from that link. Please sign in instead.'));
      }
    })().catch(() => setError(TIMED_OUT));
  }, [url]);

  // The user wants the sign-in screen, so forget any half-finished session from the link first.
  // resetSignIn never waits on the network, so this can't get stuck.
  const backToSignIn = () => {
    devLog('callback', 'back to sign in tapped');
    setError(null);
    setPhase('leaving');
    resetSignIn().catch(() => undefined);
  };

  // Navigation follows the same sign-in state the app's route guards use, so they can't disagree.
  if (!error) {
    if (phase === 'leaving' && !session) return <Redirect href="/sign-in" />;
    // Signed out: the sign-in screen (the user just confirmed their email). Otherwise wherever their state belongs.
    if (phase === 'done') return <Redirect href={session ? homeFor(session, account) : '/sign-in'} />;
  }

  if (error) {
    return (
      <Screen>
        <Title>Let’s try that again</Title>
        <Banner message={error} />
        <Button label="Back to sign in" onPress={backToSignIn} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Title>{phase === 'leaving' ? 'One moment…' : 'Confirming your email…'}</Title>
      <ActivityIndicator color={colors.primary} />
      {phase !== 'leaving' ? (
        <>
          <Body muted>Already confirmed your email?</Body>
          <Button label="Back to sign in" variant="secondary" onPress={backToSignIn} />
        </>
      ) : null}
    </Screen>
  );
}
