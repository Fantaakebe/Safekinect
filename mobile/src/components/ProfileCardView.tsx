import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { BadgeRow } from '@/components/Badges';
import { ProfilePhoto } from '@/components/ProfilePhoto';
import { RatingSummary } from '@/components/Stars';
import { colors, fonts } from '@/theme';
import { summarizeAvailability, summarizeKids } from '@/lib/profileOptions';
import type { ProfileCard } from '@/lib/types';

export function neighborhoodText(card: ProfileCard): string {
  const { name, city } = card.neighborhood;
  if (!name) return 'Boston area';
  return city && city !== name ? `${name}, ${city}` : name;
}

/** Front of a profile card: what everyone sees first. */
export function ProfileCardView({ card, onPress }: { card: ProfileCard; onPress?: () => void }) {
  const isSitter = card.role === 'sitter';
  const rate = card.hourly_rate != null ? (isSitter ? `$${card.hourly_rate}/hr` : `Offers $${card.hourly_rate}/hr`) : null;

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityHint={onPress ? 'Opens the full profile' : undefined}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}
    >
      <ProfilePhoto path={card.photo_path} name={card.display_name} style={styles.photo} />
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text style={styles.name} numberOfLines={1}>
            {card.display_name}
          </Text>
          {rate ? <Text style={styles.rate}>{rate}</Text> : null}
        </View>
        <Text style={styles.meta}>{neighborhoodText(card)}</Text>
        <RatingSummary rating={card.rating} />

        {!isSitter && card.family?.kids_ages?.length ? (
          <Text style={styles.meta}>{summarizeKids(card.family.kids_ages)}</Text>
        ) : null}
        <Text style={styles.meta}>
          {isSitter ? 'Available: ' : 'Needs: '}
          {summarizeAvailability(card.availability)}
        </Text>
        {!isSitter && card.family?.pets ? <Text style={styles.meta}>Pets: {card.family.pets}</Text> : null}

        <BadgeRow badges={card.badges} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  photo: { width: '100%', aspectRatio: 4 / 3 },
  body: { padding: 14, gap: 6 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  name: { fontSize: 22, fontFamily: fonts.heading, color: colors.text, flexShrink: 1 },
  rate: { fontSize: 16, fontWeight: '600', color: colors.primary },
  meta: { fontSize: 15, color: colors.muted },
});
