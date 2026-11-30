import { useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text, TextInput } from '@/components/Text';
import { Banner, Button } from '@/components/ui';
import { colors, fonts } from '@/theme';
import { supabase } from '@/lib/supabase';
import type { Neighborhood } from '@/lib/types';

let cached: Neighborhood[] | null = null;

export function useNeighborhoods(): { neighborhoods: Neighborhood[]; error: string | null } {
  const [neighborhoods, setNeighborhoods] = useState<Neighborhood[]>(cached ?? []);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (cached) return;
    supabase
      .from('neighborhoods')
      .select('id, name, city')
      .then(({ data, error: e }) => {
        if (e || !data) {
          setError('We couldn’t load neighborhoods. Check your connection and try again.');
          return;
        }
        // Boston neighborhoods first, then surrounding cities, each alphabetical.
        cached = [...data].sort((a, b) =>
          a.city === 'Boston' && b.city !== 'Boston' ? -1 : a.city !== 'Boston' && b.city === 'Boston' ? 1 : a.name.localeCompare(b.name),
        );
        setNeighborhoods(cached);
      });
  }, []);
  return { neighborhoods, error };
}

export function neighborhoodLabel(n: Neighborhood): string {
  return n.city === 'Boston' ? `${n.name}, Boston` : n.name;
}

export function NeighborhoodPicker({ value, onChange }: { value: string | null; onChange: (id: string) => void }) {
  const { neighborhoods, error } = useNeighborhoods();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = neighborhoods.find((n) => n.id === value);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? neighborhoods.filter((n) => neighborhoodLabel(n).toLowerCase().includes(q)) : neighborhoods;
  }, [neighborhoods, query]);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Neighborhood: ${selected ? neighborhoodLabel(selected) : 'not chosen'}`}
        onPress={() => setOpen(true)}
        style={styles.field}
      >
        <Text style={[styles.fieldText, !selected && { color: colors.muted }]}>
          {selected ? neighborhoodLabel(selected) : 'Choose your neighborhood'}
        </Text>
        <Text style={styles.chevron}>›</Text>
      </Pressable>

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={styles.modal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Your neighborhood</Text>
            <Text style={styles.modalHint}>Only your neighborhood is shown on your profile — never your address.</Text>
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search"
              placeholderTextColor={colors.muted}
              style={styles.search}
              autoCorrect={false}
            />
            <Banner message={error} />
          </View>
          <FlatList
            data={filtered}
            keyExtractor={(n) => n.id}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onChange(item.id);
                  setOpen(false);
                  setQuery('');
                }}
                style={[styles.option, item.id === value && styles.optionSelected]}
              >
                <Text style={styles.optionText}>{neighborhoodLabel(item)}</Text>
                {item.id === value ? <Text style={styles.check}>✓</Text> : null}
              </Pressable>
            )}
          />
          <View style={{ padding: 16 }}>
            <Button label="Cancel" variant="secondary" onPress={() => setOpen(false)} />
          </View>
        </SafeAreaView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  fieldText: { flex: 1, fontSize: 16, color: colors.text },
  chevron: { fontSize: 22, color: colors.muted },
  modal: { flex: 1, backgroundColor: colors.background },
  modalHeader: { padding: 16, gap: 8 },
  modalTitle: { fontSize: 22, fontFamily: fonts.heading, color: colors.text },
  modalHint: { fontSize: 14, color: colors.muted },
  search: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.text,
  },
  option: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  optionSelected: { backgroundColor: colors.primarySoft },
  optionText: { flex: 1, fontSize: 16, color: colors.text },
  check: { fontSize: 16, color: colors.primary, fontWeight: '700' },
});
