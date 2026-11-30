import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { colors } from '@/theme';

/** Read-only stars, e.g. ★★★★☆ for 4. Halves are rounded to the nearest half star. */
export function Stars({ value, size = 16 }: { value: number; size?: number }) {
  const rounded = Math.round(value * 2) / 2;
  return (
    <View style={styles.row} accessible accessibilityLabel={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Ionicons
          key={i}
          name={rounded >= i ? 'star' : rounded >= i - 0.5 ? 'star-half' : 'star-outline'}
          size={size}
          color={colors.accent}
        />
      ))}
    </View>
  );
}

/** "★ 4.7 (3 reviews)", or nothing when there are no reviews yet. */
export function RatingSummary({ rating }: { rating: { average: number | null; count: number } | undefined }) {
  if (!rating || rating.count === 0 || rating.average == null) return null;
  return (
    <View style={styles.row} accessible accessibilityLabel={`Rated ${rating.average} out of 5 from ${rating.count} reviews`}>
      <Ionicons name="star" size={14} color={colors.accent} />
      <Text style={styles.summary}>
        {Number(rating.average).toFixed(1)} ({rating.count} {rating.count === 1 ? 'review' : 'reviews'})
      </Text>
    </View>
  );
}

/** Tap a star to choose 1–5. */
export function StarPicker({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    // Each star is its own button so screen readers can pick one; the selected one is marked.
    <View style={[styles.row, { gap: 8 }]}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Pressable
          key={i}
          onPress={() => onChange(i)}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`${i} star${i === 1 ? '' : 's'}`}
          accessibilityState={{ selected: value === i }}
        >
          <Ionicons name={value >= i ? 'star' : 'star-outline'} size={36} color={colors.accent} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  summary: { fontSize: 14, color: colors.text, marginLeft: 4, fontWeight: '600' },
});
