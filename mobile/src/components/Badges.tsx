import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { colors } from '@/theme';
import { BADGES } from '@/lib/profileOptions';
import type { Badge } from '@/lib/types';

/** Shows exactly which checks someone passed — never a vague "verified". */
export function BadgeRow({ badges }: { badges: Badge[] }) {
  if (badges.length === 0) {
    return <Text style={styles.none}>No checks passed yet</Text>;
  }
  return (
    <View style={styles.row} accessibilityLabel={`Checks passed: ${badges.map((b) => BADGES[b].label).join(', ')}`}>
      {badges.map((b) => (
        <View key={b} style={styles.badge}>
          <Ionicons name={BADGES[b].icon as keyof typeof Ionicons.glyphMap} size={13} color={colors.trust} />
          <Text style={styles.label}>{BADGES[b].label}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.trustSoft,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  label: { color: colors.trust, fontSize: 12, fontWeight: '600' },
  none: { color: colors.muted, fontSize: 13 },
});
