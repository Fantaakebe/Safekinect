import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { ProfileCardView } from '@/components/ProfileCardView';
import { colors } from '@/theme';
import { AGE_GROUPS, DAYS, TIME_BLOCKS } from '@/lib/profileOptions';
import type { ProfileCard } from '@/lib/types';

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <View style={styles.detail}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

function ScheduleTable({ slots }: { slots: string[] }) {
  const days = DAYS.filter((d) => slots.some((s) => s.startsWith(`${d.id}:`)));
  if (days.length === 0) return null;
  return (
    <View style={styles.detail}>
      <Text style={styles.detailLabel}>Schedule</Text>
      {days.map((d) => (
        <Text key={d.id} style={styles.detailValue}>
          <Text style={{ fontWeight: '600' }}>{d.short}: </Text>
          {TIME_BLOCKS.filter((b) => slots.includes(`${d.id}:${b.id}`))
            .map((b) => `${b.label} (${b.hours})`)
            .join(', ')}
        </Text>
      ))}
    </View>
  );
}

/** Expanded profile: front card plus everything else that's public. */
export function ProfileDetails({ card }: { card: ProfileCard }) {
  const sitter = card.sitter;
  const family = card.family;

  return (
    <View style={{ gap: 16 }}>
      <ProfileCardView card={card} />

      <View style={styles.panel}>
        {sitter ? (
          <>
            <Detail label="About" value={card.bio} />
            <Detail
              label="Experience"
              value={sitter.experience_years != null ? `${sitter.experience_years} year${sitter.experience_years === 1 ? '' : 's'}` : null}
            />
            <Detail
              label="Comfortable with"
              value={(sitter.age_groups ?? []).map((g) => AGE_GROUPS.find((a) => a.id === g)?.label ?? g).join(', ')}
            />
            <ScheduleTable slots={card.availability} />
            <Detail
              label="References"
              value={
                sitter.reference_count > 0
                  ? `${sitter.reference_count} listed · ${sitter.confirmed_reference_count} confirmed`
                  : 'None listed yet'
              }
            />
            <Detail label="Languages" value={(sitter.languages ?? []).join(', ')} />
            <Detail label="Faith" value={sitter.faith} />
            <Detail label="Dietary practices" value={sitter.dietary_practices} />
          </>
        ) : null}

        {family ? (
          <>
            <Detail label="About the family" value={card.bio} />
            <ScheduleTable slots={card.availability} />
            <Detail label="House rules" value={family.house_rules} />
            <Detail label="Special needs" value={family.special_needs} />
          </>
        ) : null}

        <Text style={styles.privacy}>
          Contact details and exact addresses are never shown. You’ll be able to message after you both match.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 14,
  },
  detail: { gap: 3 },
  detailLabel: { fontSize: 13, fontWeight: '700', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  detailValue: { fontSize: 16, color: colors.text, lineHeight: 22 },
  privacy: { fontSize: 13, color: colors.muted, lineHeight: 18 },
});
