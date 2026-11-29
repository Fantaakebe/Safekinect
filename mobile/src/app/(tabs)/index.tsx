import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { ProfileCardView } from '@/components/ProfileCardView';
import { Banner, Button, colors } from '@/components/ui';
import { signedPhotoUrls } from '@/lib/files';
import { supabase } from '@/lib/supabase';
import type { ProfileCard } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';

const LOAD_ERROR = 'We couldn’t load profiles. Pull down to try again.';

async function fetchCards(): Promise<ProfileCard[]> {
  const { data, error } = await supabase.rpc('browse_profiles', { p_limit: 100, p_offset: 0 });
  if (error) throw error;
  const list = (data ?? []) as ProfileCard[];
  // Warm the photo URLs in one request instead of one per card.
  await signedPhotoUrls(list.map((c) => c.photo_path).filter((p): p is string => !!p)).catch(() => undefined);
  return list;
}

/**
 * Simple list of profiles on the other side (families see sitters, sitters see families).
 * Step 3 replaces this with the filtered swipe deck.
 */
export default function Browse() {
  const { account } = useAuth();
  const [cards, setCards] = useState<ProfileCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    () =>
      fetchCards().then(
        (list) => {
          setError(null);
          setCards(list);
        },
        () => setError(LOAD_ERROR),
      ),
    [],
  );

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const lookingFor = account?.role === 'family' ? 'sitters' : 'families';

  if (cards === null && !error) {
    return <ActivityIndicator color={colors.primary} style={{ marginTop: 48 }} />;
  }

  return (
    <FlatList
      data={cards ?? []}
      keyExtractor={(c) => c.id}
      contentContainerStyle={styles.list}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
      ListHeaderComponent={
        <View style={{ gap: 8 }}>
          <Banner message={error} />
          {cards && cards.length > 0 ? (
            <Text style={styles.hint}>
              {cards.length} {lookingFor} in the Boston area. Tap a card to see the full profile.
            </Text>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        !error ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No {lookingFor} yet</Text>
            <Text style={styles.hint}>New profiles show up here as soon as they’re complete.</Text>
            <Button label="Refresh" variant="secondary" onPress={onRefresh} />
          </View>
        ) : undefined
      }
      renderItem={({ item }) => <ProfileCardView card={item} onPress={() => router.push(`/profile/${item.id}`)} />}
      ItemSeparatorComponent={() => <View style={{ height: 16 }} />}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, paddingBottom: 32, gap: 0 },
  hint: { fontSize: 14, color: colors.muted, marginBottom: 8 },
  empty: { gap: 10, alignItems: 'stretch', marginTop: 32 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
});
