import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { Text, TextInput } from '@/components/Text';
import { Banner, Body, Button, Screen, Section, Title } from '@/components/ui';
import { colors } from '@/theme';
import { friendlyError } from '@/lib/errors';
import { REPORT_REASONS, reportUser } from '@/lib/safety';
import type { ReportReason } from '@/lib/types';

const MAX_DETAILS = 1000;

/** Report a person, a message they sent you, or a review they wrote about you. Only SafeKinect admins see reports. */
export default function Report() {
  const { targetId, name, messageId, reviewId } = useLocalSearchParams<{
    targetId: string;
    name?: string;
    messageId?: string;
    reviewId?: string;
  }>();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [block, setBlock] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const who = name || 'this person';
  const what = messageId ? 'this message' : reviewId ? 'this review' : who;

  const submit = async () => {
    if (!reason) {
      setError('Please choose what happened.');
      return;
    }
    setSending(true);
    setError(null);
    try {
      await reportUser({ targetId, reason, details, messageId, reviewId, block });
      setSent(true);
    } catch (e) {
      setError(friendlyError(e, 'We couldn’t send your report. Please try again.'));
    } finally {
      setSending(false);
    }
  };

  const done = () => {
    if (block) {
      // They're gone from Matches and profiles now, so go back to the list.
      if (router.canDismiss()) router.dismissAll();
      router.navigate('/matches');
    } else {
      router.back();
    }
  };

  if (sent) {
    return (
      <Screen>
        <Title>Thanks for telling us</Title>
        <Body>
          Our team will review your report. {who} won’t be told who reported them.
          {block ? ` You’ve also blocked ${who}, so you won’t see each other again.` : ''}
        </Body>
        <Body muted>If a child is in immediate danger, call 911 first.</Body>
        <Button label="Done" onPress={done} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Title>Report {what}</Title>
      <Body muted>Reports are private. Only the SafeKinect team sees them, and {who} won’t know it was you.</Body>
      <Banner message={error} />

      <Section title="What happened?">
        <View style={styles.reasons}>
          {REPORT_REASONS.map((r) => (
            <Pressable
              key={r.id}
              onPress={() => setReason(r.id)}
              accessibilityRole="radio"
              accessibilityState={{ selected: reason === r.id }}
              style={[styles.reason, reason === r.id && styles.reasonSelected]}
            >
              <Text style={[styles.reasonText, reason === r.id && styles.reasonTextSelected]}>{r.label}</Text>
            </Pressable>
          ))}
        </View>
      </Section>

      <Section title="Details (optional)" hint="Anything that helps us understand. Don’t include passwords or card numbers.">
        <TextInput
          style={styles.input}
          value={details}
          onChangeText={setDetails}
          multiline
          maxLength={MAX_DETAILS}
          placeholder="What happened, and when?"
          placeholderTextColor={colors.muted}
          accessibilityLabel="Details"
        />
      </Section>

      <View style={styles.blockRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.blockLabel}>Also block {who}</Text>
          <Text style={styles.blockHint}>Ends your match and you won’t see each other again.</Text>
        </View>
        <Switch
          value={block}
          onValueChange={setBlock}
          trackColor={{ true: colors.primary, false: colors.border }}
          ios_backgroundColor={colors.border}
          accessibilityLabel={`Also block ${who}`}
        />
      </View>

      <Button label="Send report" onPress={submit} loading={sending} disabled={!reason} />
      <Button label="Cancel" variant="link" onPress={() => router.back()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  reasons: { gap: 8 },
  reason: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
  },
  reasonSelected: { borderColor: colors.primary, backgroundColor: colors.primary },
  reasonText: { fontSize: 15, color: colors.text },
  reasonTextSelected: { color: colors.primaryText, fontWeight: '600' },
  input: {
    minHeight: 100,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
    textAlignVertical: 'top',
  },
  blockRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  blockLabel: { fontSize: 16, color: colors.text, fontWeight: '600' },
  blockHint: { fontSize: 13, color: colors.muted },
});
