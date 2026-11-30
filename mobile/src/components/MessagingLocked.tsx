import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { Button } from '@/components/ui';
import { colors, fonts } from '@/theme';
import { messagingStatus, unlockChecks } from '@/lib/messaging';
import type { Account } from '@/lib/types';

/** Shown instead of the message box until the user passes the checks that unlock messaging. */
export function MessagingLocked({ account }: { account: Account }) {
  const checks = unlockChecks(account);
  return (
    <View style={styles.panel} accessibilityLabel="Messaging is locked">
      <View style={styles.titleRow}>
        <Ionicons name="lock-closed" size={20} color={colors.info} />
        <Text style={styles.title} accessibilityRole="header">
          Messaging is locked
        </Text>
      </View>
      <Text style={styles.body}>{messagingStatus(account)}</Text>
      {checks ? (
        <View style={styles.list}>
          {checks.map((c) => (
            <View key={c.label} style={styles.check} accessibilityLabel={`${c.label}: ${c.done ? 'passed' : 'not done'}`}>
              <Ionicons
                name={c.done ? 'checkmark-circle' : 'ellipse-outline'}
                size={20}
                color={c.done ? colors.trust : colors.muted}
              />
              <Text style={styles.checkLabel}>
                {c.label}
                {c.note ? <Text style={styles.note}> · {c.note}</Text> : null}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {account.role === 'sitter' ? (
        <Text style={styles.note}>CPR and first aid show on your profile but don’t unlock messaging.</Text>
      ) : null}
      <Button label="Go to safety checks" onPress={() => router.navigate('/profile')} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: colors.infoBg, borderRadius: 14, padding: 14, gap: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 18, fontFamily: fonts.heading, color: colors.text },
  body: { fontSize: 15, lineHeight: 21, color: colors.text },
  list: { gap: 8 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  checkLabel: { flex: 1, fontSize: 15, color: colors.text },
  note: { fontSize: 13, color: colors.muted },
});
