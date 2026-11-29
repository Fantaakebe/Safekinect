import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert } from 'react-native';

import { ProfileDetails } from '@/components/ProfileDetails';
import { Banner, Button, colors, Screen } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import type { ProfileCard } from '@/lib/types';

/** Expanded profile for one user (yours, or someone on the other side). Opened from Matches, it can unmatch. */
export default function ProfileScreen() {
  const { id, matchId } = useLocalSearchParams<{ id: string; matchId?: string }>();
  const [card, setCard] = useState<ProfileCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unmatching, setUnmatching] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.rpc('profile_card', { p_target: id }).then(({ data, error: e }) => {
      if (!active) return;
      if (e) setError('We couldn’t load this profile. Please try again.');
      else if (!data) setError('This profile isn’t available.');
      else setCard(data as ProfileCard);
    });
    return () => {
      active = false;
    };
  }, [id]);

  const unmatch = async () => {
    setUnmatching(true);
    const { error: e } = await supabase.rpc('unmatch', { p_match: matchId });
    setUnmatching(false);
    if (e) setError(friendlyError(e, 'We couldn’t unmatch right now. Please try again.'));
    else router.back();
  };

  const confirmUnmatch = () =>
    Alert.alert(
      `Unmatch ${card?.display_name ?? ''}?`.replace(' ?', '?'),
      'You won’t see each other in Discover or Matches again. This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Unmatch', style: 'destructive', onPress: unmatch },
      ],
    );

  return (
    <Screen>
      <Banner message={error} />
      {matchId && card ? <Banner tone="success" message="You matched! Messaging is coming soon." /> : null}
      {card ? <ProfileDetails card={card} /> : !error ? <ActivityIndicator color={colors.primary} style={{ marginTop: 48 }} /> : null}
      {matchId && card ? <Button label="Unmatch" variant="link" onPress={confirmUnmatch} loading={unmatching} /> : null}
    </Screen>
  );
}
