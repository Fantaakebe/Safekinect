import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Chip, Screen, Section } from '@/components/ui';
import { saveFilters, useFilters } from '@/lib/filters';
import { AGE_GROUPS, BADGES, DAYS, TIME_BLOCKS } from '@/lib/profileOptions';
import type { Badge, DeckFilters } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';

const DISTANCES = [1, 2, 5, 10];
const FAMILY_MAX_RATES = [20, 25, 30, 35];
const SITTER_MIN_RATES = [18, 20, 25, 30];
const FAMILY_BADGES: Badge[] = ['phone', 'edu', 'video_id', 'cpr', 'first_aid'];
const SITTER_BADGES: Badge[] = ['phone', 'work_email', 'video_id'];

function toggle<T>(list: T[] | undefined, item: T): T[] {
  const current = list ?? [];
  return current.includes(item) ? current.filter((x) => x !== item) : [...current, item];
}

export default function Filters() {
  const { account } = useAuth();
  const saved = useFilters(account?.id);
  if (!account || !saved) return null;
  // Keyed so the form starts from the saved filters once they've loaded.
  return <FiltersForm key={account.id} userId={account.id} isFamily={account.role === 'family'} initial={saved} />;
}

function FiltersForm({ userId, isFamily, initial }: { userId: string; isFamily: boolean; initial: DeckFilters }) {
  const [f, setF] = useState<DeckFilters>(initial);
  const set = (patch: Partial<DeckFilters>) => setF((prev) => ({ ...prev, ...patch }));

  const apply = async () => {
    // Drop empty values so "any" is stored as unset.
    const clean = Object.fromEntries(
      Object.entries(f).filter(([, v]) => v != null && v !== false && !(Array.isArray(v) && v.length === 0)),
    ) as DeckFilters;
    await saveFilters(userId, clean);
    router.back();
  };

  const rateOptions = isFamily ? FAMILY_MAX_RATES : SITTER_MIN_RATES;
  const rateValue = isFamily ? f.max_rate : f.min_rate;
  const setRate = (v: number | undefined) => set(isFamily ? { max_rate: v } : { min_rate: v });

  return (
    <Screen>
      <Section title="Distance" hint="Measured between neighborhood centers.">
        <View style={styles.chips}>
          <Chip label="Any" selected={f.max_miles == null} onPress={() => set({ max_miles: undefined })} />
          {DISTANCES.map((d) => (
            <Chip key={d} label={`Within ${d} mi`} selected={f.max_miles === d} onPress={() => set({ max_miles: d })} />
          ))}
        </View>
      </Section>

      <Section title={isFamily ? 'Hourly rate up to' : 'Offers at least'}>
        <View style={styles.chips}>
          <Chip label="Any" selected={rateValue == null} onPress={() => setRate(undefined)} />
          {rateOptions.map((r) => (
            <Chip key={r} label={`$${r}/hr`} selected={rateValue === r} onPress={() => setRate(r)} />
          ))}
        </View>
      </Section>

      <Section
        title="Days"
        hint={isFamily ? 'Show sitters free on any of these days.' : 'Show families who need help on any of these days.'}
      >
        <View style={styles.chips}>
          {DAYS.map((d) => (
            <Chip key={d.id} label={d.short} selected={!!f.days?.includes(d.id)} onPress={() => set({ days: toggle(f.days, d.id) })} />
          ))}
        </View>
      </Section>

      <Section title="Times">
        <View style={styles.chips}>
          {TIME_BLOCKS.map((b) => (
            <Chip
              key={b.id}
              label={`${b.label} (${b.hours})`}
              selected={!!f.blocks?.includes(b.id)}
              onPress={() => set({ blocks: toggle(f.blocks, b.id) })}
            />
          ))}
        </View>
      </Section>

      {isFamily ? (
        <Section title="Kids’ ages">
          <View style={styles.chips}>
            <Chip
              label="Comfortable with all my kids’ ages"
              selected={!!f.fits_my_kids}
              onPress={() => set({ fits_my_kids: !f.fits_my_kids })}
            />
          </View>
        </Section>
      ) : (
        <>
          <Section title="Kids’ ages" hint="Show families with a child in any of these groups.">
            <View style={styles.chips}>
              {AGE_GROUPS.map((g) => (
                <Chip
                  key={g.id}
                  label={g.label}
                  selected={!!f.age_groups?.includes(g.id)}
                  onPress={() => set({ age_groups: toggle(f.age_groups, g.id) })}
                />
              ))}
            </View>
          </Section>
          <Section title="Pets">
            <View style={styles.chips}>
              <Chip label="No pets" selected={!!f.no_pets} onPress={() => set({ no_pets: !f.no_pets })} />
            </View>
          </Section>
        </>
      )}

      <Section title="Checks passed" hint="Only show people who passed all of the checks you pick.">
        <View style={styles.chips}>
          {(isFamily ? FAMILY_BADGES : SITTER_BADGES).map((b) => (
            <Chip key={b} label={BADGES[b].label} selected={!!f.badges?.includes(b)} onPress={() => set({ badges: toggle(f.badges, b) })} />
          ))}
        </View>
      </Section>

      <Button label="Show results" onPress={apply} />
      <Button label="Clear all filters" variant="link" onPress={() => setF({})} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
