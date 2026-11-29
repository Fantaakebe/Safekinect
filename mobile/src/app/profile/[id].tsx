import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator } from 'react-native';

import { ProfileDetails } from '@/components/ProfileDetails';
import { Banner, colors, Screen } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import type { ProfileCard } from '@/lib/types';

/** Expanded profile for one user (yours, or someone on the other side). */
export default function ProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [card, setCard] = useState<ProfileCard | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <Screen>
      <Banner message={error} />
      {card ? <ProfileDetails card={card} /> : !error ? <ActivityIndicator color={colors.primary} style={{ marginTop: 48 }} /> : null}
    </Screen>
  );
}
