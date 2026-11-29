import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { neighborhoodText } from '@/components/ProfileCardView';
import { ProfilePhoto } from '@/components/ProfilePhoto';
import { Button, colors, Screen } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import type { ProfileCard } from '@/lib/types';

/** Shown right after a swipe creates a match. */
export default function MatchCelebration() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [card, setCard] = useState<ProfileCard | null>(null);

  useEffect(() => {
    let active = true;
    supabase.rpc('profile_card', { p_target: id }).then(({ data }) => {
      if (active && data) setCard(data as ProfileCard);
    });
    return () => {
      active = false;
    };
  }, [id]);

  const name = card?.display_name ?? 'They';

  return (
    <Screen>
      <View style={styles.center}>
        <Ionicons name="heart" size={44} color={colors.success} />
        <Text style={styles.title}>It’s a match!</Text>
        <Text style={styles.body}>
          {card ? `You and ${name} are both interested.` : 'You’re both interested.'}
        </Text>
        {card ? (
          <>
            <ProfilePhoto path={card.photo_path} name={card.display_name} style={styles.photo} />
            <Text style={styles.name}>{card.display_name}</Text>
            <Text style={styles.meta}>{neighborhoodText(card)}</Text>
          </>
        ) : null}
        <Text style={styles.note}>
          Messaging is coming soon. Until then, contact details stay private on both sides.
        </Text>
      </View>
      <Button
        label="See my matches"
        onPress={() => {
          router.back();
          router.navigate('/matches');
        }}
      />
      <Button label="Keep swiping" variant="secondary" onPress={() => router.back()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: 10, paddingTop: 24, paddingBottom: 12 },
  title: { fontSize: 30, fontWeight: '800', color: colors.text },
  body: { fontSize: 17, color: colors.text, textAlign: 'center' },
  photo: { width: 160, height: 160, borderRadius: 80, marginTop: 12 },
  name: { fontSize: 22, fontWeight: '700', color: colors.text },
  meta: { fontSize: 15, color: colors.muted },
  note: { fontSize: 14, color: colors.muted, textAlign: 'center', lineHeight: 20, marginTop: 12 },
});
