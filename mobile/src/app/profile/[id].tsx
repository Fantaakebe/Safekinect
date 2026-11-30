import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { ProfileDetails } from '@/components/ProfileDetails';
import { Stars } from '@/components/Stars';
import { Banner, Button, Screen, Section } from '@/components/ui';
import { colors } from '@/theme';
import { friendlyError } from '@/lib/errors';
import { confirmBlock, openReport } from '@/lib/safety';
import { supabase } from '@/lib/supabase';
import type { ProfileCard, Review } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';

function reviewDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

/**
 * Expanded profile for one user (yours, or someone on the other side), with their reviews.
 * For other people: report and block. Opened from Matches, it can also unmatch.
 */
export default function ProfileScreen() {
  const { id, matchId } = useLocalSearchParams<{ id: string; matchId?: string }>();
  const { account } = useAuth();
  const [card, setCard] = useState<ProfileCard | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [unmatching, setUnmatching] = useState(false);
  const isMe = account?.id === id;

  useEffect(() => {
    let active = true;
    supabase.rpc('profile_card', { p_target: id }).then(({ data, error: e }) => {
      if (!active) return;
      if (e) setError('We couldn’t load this profile. Please try again.');
      else if (!data) setError('This profile isn’t available.');
      else setCard(data as ProfileCard);
    });
    supabase.rpc('get_reviews', { p_user: id }).then(({ data }) => {
      if (active && data) setReviews(data as Review[]);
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
      'You won’t see each other in Discover or Matches again. This can’t be undone. If you both said you met up, you can still review each other for 14 days.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Unmatch', style: 'destructive', onPress: unmatch },
      ],
    );

  return (
    <Screen>
      <Banner message={error} />
      {matchId && card ? <Banner tone="success" message="You matched with each other." /> : null}
      {card ? <ProfileDetails card={card} /> : !error ? <ActivityIndicator color={colors.primary} style={{ marginTop: 48 }} /> : null}

      {card ? (
        <Section
          title="Reviews"
          hint={reviews.length ? undefined : 'No reviews yet. Reviews appear after families and sitters meet up.'}
        >
          {reviews.map((r) => (
            <View key={r.id} style={styles.review}>
              <View style={styles.reviewTop}>
                <Stars value={r.rating} size={14} />
                <Text style={styles.reviewMeta}>
                  {r.reviewer_name} · {reviewDate(r.created_at)}
                </Text>
              </View>
              {r.comment ? <Text style={styles.reviewText}>{r.comment}</Text> : null}
              {isMe ? (
                <Button
                  label="Report this review"
                  variant="link"
                  onPress={() => openReport({ targetId: r.reviewer_id, name: r.reviewer_name, reviewId: r.id })}
                />
              ) : null}
            </View>
          ))}
        </Section>
      ) : null}

      {card && !isMe ? (
        <View style={styles.actions}>
          {matchId ? <Button label="Unmatch" variant="danger" onPress={confirmUnmatch} loading={unmatching} /> : null}
          <Button
            label={`Report ${card.display_name}`}
            variant="link"
            onPress={() => openReport({ targetId: card.id, name: card.display_name })}
          />
          <Button label={`Block ${card.display_name}`} variant="danger" onPress={() => confirmBlock(card.id, card.display_name, setError)} />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  review: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    gap: 6,
  },
  reviewTop: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  reviewMeta: { fontSize: 13, color: colors.muted },
  reviewText: { fontSize: 15, lineHeight: 21, color: colors.text },
  actions: { gap: 0, marginTop: 8 },
});
