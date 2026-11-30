import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { Button } from '@/components/ui';
import { colors } from '@/theme';

const MAX_KIDS = 10;

function Stepper({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label === '−' ? 'Younger' : 'Older'}
      onPress={onPress}
      disabled={disabled}
      style={[styles.step, disabled && { opacity: 0.35 }]}
    >
      <Text style={styles.stepLabel}>{label}</Text>
    </Pressable>
  );
}

/** One row per child with an age stepper (0 = under 1, max 17). */
export function KidsAgesEditor({ value, onChange }: { value: number[]; onChange: (next: number[]) => void }) {
  const setAge = (i: number, age: number) => onChange(value.map((a, j) => (j === i ? Math.max(0, Math.min(17, age)) : a)));

  return (
    <View style={{ gap: 8 }}>
      {value.map((age, i) => (
        <View key={i} style={styles.row}>
          <Text style={styles.child}>Child {i + 1}</Text>
          <Stepper label="−" onPress={() => setAge(i, age - 1)} disabled={age <= 0} />
          <Text style={styles.age} accessibilityLabel={`Child ${i + 1} age ${age === 0 ? 'under 1' : age}`}>
            {age === 0 ? 'Under 1' : `${age} yr${age === 1 ? '' : 's'}`}
          </Text>
          <Stepper label="+" onPress={() => setAge(i, age + 1)} disabled={age >= 17} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove child ${i + 1}`}
            onPress={() => onChange(value.filter((_, j) => j !== i))}
            style={styles.remove}
          >
            <Text style={styles.removeLabel}>Remove</Text>
          </Pressable>
        </View>
      ))}
      {value.length < MAX_KIDS ? (
        <Button label={value.length === 0 ? 'Add a child' : 'Add another child'} variant="secondary" onPress={() => onChange([...value, 3])} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 8,
  },
  child: { flex: 1, fontSize: 15, color: colors.text, fontWeight: '600' },
  step: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepLabel: { fontSize: 20, color: colors.primary, fontWeight: '600' },
  age: { minWidth: 64, textAlign: 'center', fontSize: 15, color: colors.text },
  remove: { paddingHorizontal: 6, paddingVertical: 10 },
  removeLabel: { color: colors.danger, fontSize: 14 },
});
