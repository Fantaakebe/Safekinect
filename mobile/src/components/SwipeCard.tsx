import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BadgeRow } from '@/components/Badges';
import { neighborhoodText } from '@/components/ProfileCardView';
import { ProfilePhoto } from '@/components/ProfilePhoto';
import { colors } from '@/components/ui';
import { summarizeAvailability, summarizeKids } from '@/lib/profileOptions';
import type { DeckCard } from '@/lib/types';

export function distanceText(miles: number | null): string | null {
  if (miles == null) return null;
  if (miles < 0.3) return 'In your neighborhood';
  return `About ${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi away`;
}

/** Short "why this fits" lines, written from the viewer's side. */
function fitReasons(card: DeckCard): { text: string; good: boolean }[] {
  const { fit } = card;
  const viewerIsFamily = card.role === 'sitter';
  const reasons: { text: string; good: boolean }[] = [];
  if (fit.needed_slots > 0) {
    const all = fit.shared_slots === fit.needed_slots;
    reasons.push({
      text: viewerIsFamily
        ? all
          ? 'Free for all the times you need'
          : `Free for ${fit.shared_slots} of the ${fit.needed_slots} times you need`
        : all
          ? 'You’re free for all the times they need'
          : `You’re free for ${fit.shared_slots} of the ${fit.needed_slots} times they need`,
      good: fit.shared_slots > 0,
    });
  }
  reasons.push({
    text: viewerIsFamily
      ? fit.within_budget
        ? 'Within your rate'
        : 'Above the rate you offer'
      : fit.within_budget
        ? 'Offers your rate or more'
        : 'Offers less than your rate',
    good: fit.within_budget,
  });
  if (fit.kids_fit) {
    reasons.push({
      text: viewerIsFamily ? 'Comfortable with your kids’ ages' : 'Kids’ ages you’re comfortable with',
      good: true,
    });
  }
  return reasons;
}

/** Big card for the swipe deck. Only public fields; tap to open the full profile. */
export function SwipeCard({ card, onOpen }: { card: DeckCard; onOpen: () => void }) {
  const isSitter = card.role === 'sitter';
  const rate = card.hourly_rate != null ? (isSitter ? `$${card.hourly_rate}/hr` : `Offers $${card.hourly_rate}/hr`) : null;
  const distance = distanceText(card.fit.miles);

  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`${card.display_name}, ${neighborhoodText(card)}`}
      accessibilityHint="Opens the full profile"
      style={styles.card}
    >
      <View style={styles.photoWrap}>
        <ProfilePhoto path={card.photo_path} name={card.display_name} style={StyleSheet.absoluteFill} />
        <View style={styles.score} accessibilityLabel={`${card.fit.score} percent fit`}>
          <Text style={styles.scoreText}>{card.fit.score}% fit</Text>
        </View>
      </View>

      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text style={styles.name} numberOfLines={1}>
            {card.display_name}
          </Text>
          {rate ? <Text style={styles.rate}>{rate}</Text> : null}
        </View>
        <Text style={styles.meta} numberOfLines={1}>
          {neighborhoodText(card)}
          {distance ? ` · ${distance}` : ''}
        </Text>
        {!isSitter && card.family?.kids_ages?.length ? (
          <Text style={styles.meta} numberOfLines={1}>
            {summarizeKids(card.family.kids_ages)}
            {card.family.pets ? ` · Pets: ${card.family.pets}` : ''}
          </Text>
        ) : null}
        {isSitter && card.sitter?.experience_years != null ? (
          <Text style={styles.meta}>
            {card.sitter.experience_years} year{card.sitter.experience_years === 1 ? '' : 's'} of experience
          </Text>
        ) : null}
        <Text style={styles.meta} numberOfLines={1}>
          {isSitter ? 'Available: ' : 'Needs: '}
          {summarizeAvailability(card.availability)}
        </Text>

        <View style={styles.reasons}>
          {fitReasons(card).map((r) => (
            <View key={r.text} style={styles.reason}>
              <Ionicons
                name={r.good ? 'checkmark-circle' : 'remove-circle-outline'}
                size={16}
                color={r.good ? colors.success : colors.muted}
              />
              <Text style={styles.reasonText}>{r.text}</Text>
            </View>
          ))}
        </View>

        <BadgeRow badges={card.badges} />
        <Text style={styles.more}>Tap for full profile</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  photoWrap: { flex: 1, minHeight: 140 },
  score: {
    position: 'absolute',
    top: 12,
    left: 12,
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  scoreText: { color: colors.primary, fontWeight: '700', fontSize: 13 },
  body: { padding: 16, gap: 5 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  name: { fontSize: 24, fontWeight: '700', color: colors.text, flexShrink: 1 },
  rate: { fontSize: 16, fontWeight: '600', color: colors.primary },
  meta: { fontSize: 15, color: colors.muted },
  reasons: { gap: 3, marginVertical: 4 },
  reason: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  reasonText: { fontSize: 14, color: colors.text, flexShrink: 1 },
  more: { fontSize: 13, color: colors.primary, fontWeight: '600', marginTop: 4 },
});
