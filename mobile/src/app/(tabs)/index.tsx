import { Redirect, router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { SwipeDeck } from '@/components/SwipeDeck';
import { Banner, Button } from '@/components/ui';
import { colors, fonts } from '@/theme';
import { friendlyError } from '@/lib/errors';
import { signedPhotoUrls } from '@/lib/files';
import { countFilters, loadFilters, useFilters } from '@/lib/filters';
import { supabase } from '@/lib/supabase';
import type { DeckCard, DeckFilters } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';

const BATCH = 20;

async function fetchDeck(filters: DeckFilters): Promise<DeckCard[]> {
  const { data, error } = await supabase.rpc('get_deck', { p_filters: filters, p_limit: BATCH });
  if (error) throw error;
  const list = (data ?? []) as DeckCard[];
  // Warm the photo URLs in one request instead of one per card.
  await signedPhotoUrls(list.map((c) => c.photo_path).filter((p): p is string => !!p)).catch(() => undefined);
  return list;
}

/** Admin accounts don't use Discover; send them to the Admin tab. */
export default function DeckTab() {
  const { account } = useAuth();
  if (account?.is_admin) return <Redirect href="/admin" />;
  return <Deck />;
}

/** Swipe deck: the other side's profiles, best fit first, with your filters applied. */
function Deck() {
  const { account } = useAuth();
  const userId = account?.id;
  const filters = useFilters(userId);

  const [cards, setCards] = useState<DeckCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exhausted, setExhausted] = useState(false);
  const [loading, setLoading] = useState(false);
  // Swipes still being saved; the server may return those profiles again until they land.
  const swiped = useRef(new Set<string>());

  useEffect(() => {
    if (userId) loadFilters(userId).catch(() => undefined);
  }, [userId]);

  const load = useCallback(
    (replace: boolean) => {
      if (!filters) return Promise.resolve();
      setLoading(true);
      return fetchDeck(filters)
        .then(
          (list) => {
            setError(null);
            // A short batch means the server has nothing more for these filters.
            setExhausted(list.length < BATCH);
            setCards((prev) => {
              const keep = replace ? [] : (prev ?? []);
              const known = new Set(keep.map((c) => c.id));
              return [...keep, ...list.filter((c) => !known.has(c.id) && !swiped.current.has(c.id))];
            });
          },
          (e) => {
            setError(friendlyError(e, 'We couldn’t load profiles. Please try again.'));
            setCards((prev) => prev ?? []);
          },
        )
        .finally(() => setLoading(false));
    },
    [filters],
  );

  // Reload from scratch whenever the filters change (including the first load).
  useEffect(() => {
    Promise.resolve().then(() => load(true));
  }, [load]);

  // Fetch more before the deck runs out.
  useEffect(() => {
    if (cards && cards.length <= 3 && cards.length > 0 && !exhausted && !loading) {
      Promise.resolve().then(() => load(false));
    }
  }, [cards, exhausted, loading, load]);

  const onSwipe = (card: DeckCard, liked: boolean) => {
    swiped.current.add(card.id);
    setCards((prev) => (prev ?? []).filter((c) => c.id !== card.id));
    supabase.rpc('record_swipe', { p_target: card.id, p_liked: liked }).then(({ data, error: e }) => {
      if (e) {
        // Put the card back so nothing is silently lost.
        swiped.current.delete(card.id);
        setCards((prev) => [card, ...(prev ?? [])]);
        setError(friendlyError(e, 'We couldn’t save that swipe. Please try again.'));
        return;
      }
      setError(null);
      const result = data as { matched: boolean; match_id?: string };
      if (result.matched) router.push({ pathname: '/match', params: { id: card.id, matchId: result.match_id } });
    });
  };

  const onResetPasses = async () => {
    const { error: e } = await supabase.rpc('reset_passes');
    if (e) {
      setError('We couldn’t bring those profiles back. Please try again.');
      return;
    }
    swiped.current.clear();
    await load(true);
  };

  if (!account) return null;
  const lookingFor = account.role === 'family' ? 'sitters' : 'families';
  const activeFilters = filters ? countFilters(filters) : 0;

  return (
    <View style={styles.screen}>
      <View style={styles.toolbar}>
        <Text style={styles.hint}>{activeFilters > 0 ? `${activeFilters} filter${activeFilters === 1 ? '' : 's'} on` : 'Best fits first'}</Text>
        <Button
          label={activeFilters > 0 ? `Filters (${activeFilters})` : 'Filters'}
          variant="link"
          onPress={() => router.push('/filters')}
        />
      </View>

      <Banner message={error} />

      {cards === null ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 48 }} />
      ) : cards.length > 0 ? (
        <SwipeDeck cards={cards} onSwipe={onSwipe} onOpen={(c) => router.push(`/profile/${c.id}`)} />
      ) : loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 48 }} />
      ) : (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>You’re all caught up</Text>
          <Text style={styles.emptyBody}>
            {activeFilters > 0
              ? `No more ${lookingFor} match your filters right now. Try loosening them.`
              : `You’ve seen every ${account.role === 'family' ? 'sitter' : 'family'} near you. New profiles show up here as people join.`}
          </Text>
          {activeFilters > 0 ? <Button label="Change filters" onPress={() => router.push('/filters')} /> : null}
          <Button label="Show people I passed on" variant="secondary" onPress={onResetPasses} />
          <Button label="Check again" variant="link" onPress={() => load(true)} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 16, paddingTop: 4, paddingBottom: 20, gap: 8 },
  toolbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  hint: { fontSize: 14, color: colors.muted },
  empty: { gap: 12, marginTop: 40 },
  emptyTitle: { fontSize: 22, fontFamily: fonts.heading, color: colors.text, textAlign: 'center' },
  emptyBody: { fontSize: 16, color: colors.muted, textAlign: 'center', lineHeight: 22, marginBottom: 8 },
});
