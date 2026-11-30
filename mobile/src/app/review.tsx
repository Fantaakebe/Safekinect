import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { Text, TextInput } from '@/components/Text';
import { StarPicker } from '@/components/Stars';
import { Banner, Body, Button, Screen, Section, Title } from '@/components/ui';
import { colors } from '@/theme';
import { apiPost } from '@/lib/api';
import { friendlyError } from '@/lib/errors';

const MAX_COMMENT = 500;

type ReviewResponse = { status: 'visible' | 'pending'; review: { rating: number }; detail: string | null };

/** Leave (or update) a review after you've both confirmed you met up. Opened from Matches. */
export default function LeaveReview() {
  const { matchId, name, rating: initialRating, comment: initialComment } = useLocalSearchParams<{
    matchId: string;
    name?: string;
    rating?: string;
    comment?: string;
  }>();
  const [rating, setRating] = useState(Number(initialRating) || 0);
  const [comment, setComment] = useState(initialComment ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingNote, setPendingNote] = useState<string | null>(null);
  const who = name || 'them';

  const submit = async () => {
    if (!rating) {
      setError('Please choose 1 to 5 stars.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await apiPost<ReviewResponse>(`/matches/${matchId}/review`, {
        rating,
        comment: comment.trim() || null,
      });
      if (result.status === 'pending') setPendingNote(result.detail);
      else router.back();
    } catch (e) {
      // e.g. contact details in the comment: keep what they wrote so they can fix it.
      setError(friendlyError(e, 'We couldn’t save your review. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  if (pendingNote) {
    return (
      <Screen>
        <Title>Review sent</Title>
        <Body>{pendingNote}</Body>
        <Button label="Done" onPress={() => router.back()} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Title>Review {who}</Title>
      <Body muted>
        Your review shows on {who}’s profile with your public name, so other families and sitters can see it. Keep it
        honest and about your experience.
      </Body>
      <Banner message={error} />
      <StarPicker value={rating} onChange={setRating} />
      <Section title="Comment (optional)" hint="Please leave out phone numbers, emails, links and addresses.">
        <TextInput
          style={styles.input}
          value={comment}
          onChangeText={setComment}
          multiline
          maxLength={MAX_COMMENT}
          placeholder="How did it go?"
          placeholderTextColor={colors.muted}
          accessibilityLabel="Comment"
        />
        <Text style={styles.count}>
          {comment.length}/{MAX_COMMENT}
        </Text>
      </Section>
      <Button label={initialRating ? 'Update review' : 'Post review'} onPress={submit} loading={saving} disabled={!rating} />
      <Button label="Cancel" variant="link" onPress={() => router.back()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: 110,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
    textAlignVertical: 'top',
  },
  count: { fontSize: 12, color: colors.muted, alignSelf: 'flex-end' },
});
