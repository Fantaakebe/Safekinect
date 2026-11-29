import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { neighborhoodText } from '@/components/ProfileCardView';
import { ProfilePhoto } from '@/components/ProfilePhoto';
import { Banner, Button, colors } from '@/components/ui';
import { signedPhotoUrls } from '@/lib/files';
import { supabase } from '@/lib/supabase';
import type { Match } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';

async function fetchMatches(): Promise<Match[]> {
  const { data, error } = await supabase.rpc('get_my_matches');
  if (error) throw error;
  const list = (data ?? []) as Match[];
  await signedPhotoUrls(list.map((m) => m.card.photo_path).filter((p): p is string => !!p)).catch(() => undefined);
  return list;
}

function matchedWhen(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return 'Matched today';
  if (days === 1) return 'Matched yesterday';
  if (days < 7) return `Matched ${days} days ago`;
  return `Matched ${new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

export default function Matches() {
  const { account } = useAuth();
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    () =>
      fetchMatches().then(
        (list) => {
          setError(null);
          setMatches(list);
        },
        () => {
          setError('We couldn’t load your matches. Pull down to try again.');
          setMatches((prev) => prev ?? []);
        },
      ),
    [],
  );

  // Reload whenever the tab is opened, so new matches and unmatches show up.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (!account) return null;
  if (matches === null) return <ActivityIndicator color={colors.primary} style={{ marginTop: 48 }} />;

  return (
    <FlatList
      data={matches}
      keyExtractor={(m) => m.match_id}
      contentContainerStyle={styles.list}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
      ListHeaderComponent={
        <View style={{ gap: 8, marginBottom: 8 }}>
          <Banner message={error} />
          {matches.length > 0 ? (
            <Banner
              tone="info"
              message="Tap a match to chat. Every message is checked for common scams, and you’ll see a warning if something looks off."
            />
          ) : null}
        </View>
      }
      ListEmptyComponent={
        !error ? (
          <View style={styles.empty}>
            <Ionicons name="heart-outline" size={40} color={colors.muted} style={{ alignSelf: 'center' }} />
            <Text style={styles.emptyTitle}>No matches yet</Text>
            <Text style={styles.emptyBody}>
              When you and a {account.role === 'family' ? 'sitter' : 'family'} are both interested, you’ll see them here.
            </Text>
            <Button label="Start swiping" onPress={() => router.navigate('/')} />
          </View>
        ) : undefined
      }
      renderItem={({ item }) => (
        <Pressable
          onPress={() =>
            router.push({
              pathname: '/chat/[matchId]',
              params: { matchId: item.match_id, otherId: item.card.id, name: item.card.display_name },
            })
          }
          accessibilityRole="button"
          accessibilityLabel={`Chat with ${item.card.display_name}, ${neighborhoodText(item.card)}`}
          style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]}
        >
          <ProfilePhoto path={item.card.photo_path} name={item.card.display_name} style={styles.avatar} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.name} numberOfLines={1}>
              {item.card.display_name}
            </Text>
            {item.last_message ? (
              <Text style={styles.meta} numberOfLines={1}>
                {item.last_message.from_me ? 'You: ' : ''}
                {item.last_message.body}
              </Text>
            ) : (
              <>
                <Text style={styles.meta} numberOfLines={1}>
                  {neighborhoodText(item.card)}
                </Text>
                <Text style={styles.when}>{matchedWhen(item.matched_at)} · Say hi!</Text>
              </>
            )}
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.muted} />
        </Pressable>
      )}
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, paddingBottom: 32 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
  },
  avatar: { width: 60, height: 60, borderRadius: 30 },
  name: { fontSize: 17, fontWeight: '700', color: colors.text },
  meta: { fontSize: 14, color: colors.muted },
  when: { fontSize: 13, color: colors.primary },
  empty: { gap: 10, marginTop: 40 },
  emptyTitle: { fontSize: 20, fontWeight: '700', color: colors.text, textAlign: 'center' },
  emptyBody: { fontSize: 15, color: colors.muted, textAlign: 'center', lineHeight: 21, marginBottom: 8 },
});
