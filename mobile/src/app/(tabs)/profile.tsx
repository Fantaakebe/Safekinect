import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { ProfileCardView } from '@/components/ProfileCardView';
import { Banner, Button, Section } from '@/components/ui';
import { colors } from '@/theme';
import { friendlyError } from '@/lib/errors';
import { messagingStatus } from '@/lib/messaging';
import { supabase } from '@/lib/supabase';
import type { Account, CertificationKind, ProfileCard } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';

type CheckState = 'passed' | 'pending' | 'rejected' | 'todo';

function CheckRow({
  label,
  hint,
  state,
  actionLabel,
  onAction,
  pendingText,
}: {
  label: string;
  hint?: string;
  state: CheckState;
  actionLabel?: string;
  onAction?: () => void;
  pendingText?: string;
}) {
  const icon = { passed: 'checkmark-circle', pending: 'time', rejected: 'alert-circle', todo: 'ellipse-outline' }[state];
  const tint = { passed: colors.trust, pending: colors.info, rejected: colors.danger, todo: colors.muted }[state];
  const status = { passed: 'Passed', pending: pendingText ?? 'Pending review', rejected: 'Not approved — please upload again', todo: '' }[state];
  return (
    <View style={styles.row} accessibilityLabel={`${label}: ${status || 'not done'}`}>
      <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={24} color={tint} />
      <View style={{ flex: 1 }}>
        <Text style={styles.rowLabel}>{label}</Text>
        {status ? <Text style={[styles.rowHint, { color: tint }]}>{status}</Text> : null}
        {hint && state === 'todo' ? <Text style={styles.rowHint}>{hint}</Text> : null}
      </View>
      {actionLabel && onAction && state !== 'passed' && state !== 'pending' ? (
        <Button label={actionLabel} variant="link" onPress={onAction} />
      ) : null}
    </View>
  );
}

function certState(account: Account, kind: CertificationKind): CheckState {
  const latest = account.certifications.find((c) => c.kind === kind);
  if (account.certifications.some((c) => c.kind === kind && c.status === 'approved')) return 'passed';
  if (!latest) return 'todo';
  return latest.status === 'pending' ? 'pending' : 'rejected';
}

/** Where the profile photo stands in review, and what it means for being found. Null when there's nothing to say. */
function photoNote(account: Account): string | null {
  const status = account.photo_status;
  if (account.role === 'sitter') {
    if (status === 'approved') return null;
    if (status === 'rejected') {
      return 'Your profile photo wasn’t approved, so families can’t find you in Discover yet. Please upload a clear, recent photo of your face under Edit profile, and we’ll review it again.';
    }
    if (status === 'pending') {
      return 'Your photo is waiting for review by the SafeKinect team, usually within a day. Families can’t find you in Discover until it’s approved. If it isn’t approved, we’ll remove it and ask you for a clear, recent photo of your face.';
    }
    return 'Add a clear, recent photo of your face under Edit profile. Families can find you in Discover once the SafeKinect team approves it.';
  }
  if (status === 'rejected') {
    return 'Your family photo wasn’t approved, so we removed it. You can upload another under Edit profile; please don’t show children’s faces. Sitters can still find you without a photo.';
  }
  if (status === 'pending') {
    return 'Your family photo is waiting for review. Sitters can still find you in the meantime, and your photo will show once it’s approved.';
  }
  return null;
}

export default function MyProfile() {
  const { account, refreshAccount, signOut } = useAuth();
  const [card, setCard] = useState<ProfileCard | null>(null);
  const [error, setError] = useState<string | null>(null);

  const requestVideoId = async () => {
    setError(null);
    const { error: e } = await supabase.rpc('request_video_id');
    if (e) setError(friendlyError(e, 'We couldn’t send your request. Please try again.'));
    await refreshAccount().catch(() => undefined);
  };

  // Refresh when the tab is focused, e.g. after verifying something.
  useFocusEffect(
    useCallback(() => {
      refreshAccount().catch(() => undefined);
    }, [refreshAccount]),
  );

  // Preview exactly what other people see, straight from the database.
  useEffect(() => {
    if (!account) return;
    supabase.rpc('profile_card', { p_target: account.id }).then(({ data }) => data && setCard(data as ProfileCard));
  }, [account]);

  if (!account) return null;
  const isSitter = account.role === 'sitter';
  const passed = (at: string | null): CheckState => (at ? 'passed' : 'todo');

  // Admin accounts are hidden from families and sitters, so profile cards and safety checks don't apply.
  if (account.is_admin) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Banner
          tone="info"
          message="This is an admin account. Families and sitters never see it in Discover, on profiles or in Matches, and it can’t swipe, message or leave reviews. Use the Admin tab to review reports and safety checks."
        />
        <Button label="Sign out" variant="secondary" onPress={signOut} />
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {account.suspended ? (
        <Banner
          message="Your account is on hold while we review a report. You can’t swipe or send messages, and others can’t see your profile for now. We’ll be in touch by email."
        />
      ) : null}
      <Banner tone="info" message={photoNote(account)} />
      <Banner message={error} />
      <Section title="How others see you" hint="Tap your card to see your full profile.">
        {card ? <ProfileCardView card={card} onPress={() => router.push(`/profile/${account.id}`)} /> : null}
        <Button label="Edit profile" variant="secondary" onPress={() => router.push('/profile/edit')} />
      </Section>

      <Section
        title="Safety checks"
        hint={`To message ${isSitter ? 'families' : 'sitters'}, confirm your email and pass one more check: phone, ${
          isSitter ? '.edu email' : 'work email'
        }, or video ID. Your profile shows exactly which checks you’ve passed.`}
      >
        <View style={styles.panel}>
          <CheckRow label="Email confirmed" state={passed(account.email_verified_at)} />
          {account.phone_verification_enabled || account.phone_verified_at ? (
            <CheckRow
              label="Phone number"
              hint="Unlocks messaging."
              state={passed(account.phone_verified_at)}
              actionLabel="Verify"
              onAction={() => router.push('/verify-phone')}
            />
          ) : (
            <CheckRow label="Phone number" hint="Coming soon. Will unlock messaging." state="todo" />
          )}
          {isSitter ? (
            <CheckRow
              label=".edu email"
              hint="For current students. Unlocks messaging."
              state={passed(account.edu_verified_at)}
              actionLabel="Verify"
              onAction={() => router.push('/verify-extra-email?kind=edu')}
            />
          ) : (
            <CheckRow
              label="Work email"
              hint="Confirms where you work. Unlocks messaging."
              state={passed(account.work_email_verified_at)}
              actionLabel="Verify"
              onAction={() => router.push('/verify-extra-email?kind=work')}
            />
          )}
          <CheckRow
            label="Video ID check"
            hint="A short video call with the SafeKinect team to match you to your photo ID. We never keep a copy of your ID. Unlocks messaging."
            state={account.video_id_verified_at ? 'passed' : account.video_id_requested_at ? 'pending' : 'todo'}
            pendingText="Requested. We’ll email you to schedule a short call."
            actionLabel="Request"
            onAction={requestVideoId}
          />
          {isSitter ? (
            <>
              <CheckRow
                label="CPR certification"
                hint="Shown on your profile. Doesn’t unlock messaging."
                state={certState(account, 'cpr')}
                actionLabel="Upload"
                onAction={() => router.push('/certifications?kind=cpr')}
              />
              <CheckRow
                label="First aid certification"
                hint="Shown on your profile. Doesn’t unlock messaging."
                state={certState(account, 'first_aid')}
                actionLabel="Upload"
                onAction={() => router.push('/certifications?kind=first_aid')}
              />
            </>
          ) : null}
        </View>
        {/* An account on hold already has a notice at the top. */}
        {account.suspended ? null : (
          <Banner tone={account.can_message ? 'success' : 'info'} message={messagingStatus(account)} />
        )}
      </Section>

      {!isSitter && account.street_address ? (
        <Section title="Private details" hint="Only you can see this. Other people see your neighborhood only.">
          <View style={styles.panel}>
            <Text style={styles.rowLabel}>{account.street_address}</Text>
          </View>
        </Section>
      ) : null}

      {isSitter && account.references.length > 0 ? (
        <Section title="Your references" hint="Their emails are private. Others only see how many you’ve listed.">
          <View style={styles.panel}>
            {account.references.map((r) => (
              <Text key={r.email} style={styles.rowHint}>
                {r.name} · {r.email} · {r.confirmed ? 'Confirmed' : 'Not confirmed yet'}
              </Text>
            ))}
          </View>
        </Section>
      ) : null}

      <Button label="Sign out" variant="secondary" onPress={signOut} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 24, paddingBottom: 40 },
  panel: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 12,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  rowLabel: { fontSize: 16, color: colors.text },
  rowHint: { fontSize: 13, color: colors.muted },
});
