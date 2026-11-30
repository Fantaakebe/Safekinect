import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { Button, Field } from '@/components/ui';
import { colors } from '@/theme';

export type ReferenceDraft = { name: string; email: string; confirmed?: boolean };

const MAX_REFERENCES = 5;

export function ReferencesEditor({ value, onChange }: { value: ReferenceDraft[]; onChange: (next: ReferenceDraft[]) => void }) {
  const update = (i: number, patch: Partial<ReferenceDraft>) =>
    onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <View style={{ gap: 10 }}>
      {value.map((ref, i) => (
        <View key={i} style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>
              Reference {i + 1}
              <Text style={styles.status}>{ref.confirmed ? '  · Confirmed' : '  · Not confirmed yet'}</Text>
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remove reference ${i + 1}`}
              onPress={() => onChange(value.filter((_, j) => j !== i))}
              style={{ padding: 6 }}
            >
              <Text style={styles.remove}>Remove</Text>
            </Pressable>
          </View>
          <Field label="Name" value={ref.name} onChangeText={(name) => update(i, { name })} autoComplete="off" />
          <Field
            label="Email"
            value={ref.email}
            onChangeText={(email) => update(i, { email })}
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="off"
          />
        </View>
      ))}
      {value.length < MAX_REFERENCES ? (
        <Button label="Add a reference" variant="secondary" onPress={() => onChange([...value, { name: '', email: '' }])} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 15, fontWeight: '700', color: colors.text },
  status: { fontSize: 13, fontWeight: '400', color: colors.muted },
  remove: { color: colors.danger, fontSize: 14 },
});
