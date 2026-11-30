import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { colors } from '@/theme';
import { DAYS, slotId, TIME_BLOCKS } from '@/lib/profileOptions';

/** Weekly grid of days × time blocks. Tap a cell to toggle it. */
export function AvailabilityGrid({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    <View style={styles.grid}>
      <View style={styles.row}>
        <View style={styles.dayCell} />
        {TIME_BLOCKS.map((b) => (
          <View key={b.id} style={styles.headerCell}>
            {/* One line, shrinking a little on narrow phones ("After school" is the widest). */}
            <Text style={styles.headerLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
              {b.label}
            </Text>
            <Text style={styles.headerHours} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
              {b.hours}
            </Text>
          </View>
        ))}
      </View>
      {DAYS.map((d) => (
        <View key={d.id} style={styles.row}>
          <View style={styles.dayCell}>
            <Text style={styles.dayLabel}>{d.short}</Text>
          </View>
          {TIME_BLOCKS.map((b) => {
            const id = slotId(d.id, b.id);
            const on = value.includes(id);
            return (
              <Pressable
                key={id}
                onPress={() => toggle(id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${d.long} ${b.label}`}
                style={[styles.cell, on && styles.cellOn]}
              >
                <Text style={[styles.cellMark, on && styles.cellMarkOn]}>{on ? '✓' : ''}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: 6 },
  row: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  dayCell: { width: 40 },
  dayLabel: { fontSize: 14, fontWeight: '600', color: colors.text },
  headerCell: { flex: 1, alignItems: 'center' },
  headerLabel: { fontSize: 12, fontWeight: '600', color: colors.text, textAlign: 'center' },
  headerHours: { fontSize: 11, color: colors.muted, textAlign: 'center' },
  cell: {
    flex: 1,
    height: 40,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  cellMark: { fontSize: 16, color: colors.muted },
  cellMarkOn: { color: colors.primaryText, fontWeight: '700' },
});
