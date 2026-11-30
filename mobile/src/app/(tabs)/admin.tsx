import { useFocusEffect } from 'expo-router';
import { type ReactNode, useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { Text } from '@/components/Text';
import { ProfilePhoto } from '@/components/ProfilePhoto';
import { Stars } from '@/components/Stars';
import { Banner } from '@/components/ui';
import { colors, fonts } from '@/theme';
import { friendlyError } from '@/lib/errors';
import { REPORT_REASONS } from '@/lib/safety';
import { supabase } from '@/lib/supabase';
import type { AdminPerson, AdminQueue } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';

const REASON_LABEL = Object.fromEntries(REPORT_REASONS.map((r) => [r.id, r.label]));

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function person(p: AdminPerson): string {
  return `${p.full_name} (${p.role}${p.email ? `, ${p.email}` : ''})${p.suspended ? ' · ON HOLD' : ''}`;
}

/**
 * Admin review. Only visible to accounts in public.admins, and every action is checked again in the
 * database. Shows private details (emails, who reported whom): never screenshot or share them.
 */
export default function Admin() {
  const { account } = useAuth();
  const [queue, setQueue] = useState<AdminQueue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_queue');
    if (e) setError(friendlyError(e, 'We couldn’t load the admin queue. Pull down to try again.'));
    else {
      setError(null);
      setQueue(data as AdminQueue);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const run = async (fn: string, args: Record<string, unknown>) => {
    const { error: e } = await supabase.rpc(fn, args);
    if (e) setError(friendlyError(e, 'That didn’t work. Please try again.'));
    await load();
  };

  const confirm = (title: string, message: string, action: string, onYes: () => void) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: action, style: 'destructive', onPress: onYes },
    ]);

  const hold = (p: AdminPerson, reason: string) =>
    confirm(
      `Put ${p.full_name} on hold?`,
      'They won’t be able to swipe or message, and nobody will see their profile until you lift the hold.',
      'Put on hold',
      () => run('admin_set_suspended', { p_user: p.id, p_suspended: true, p_reason: reason }),
    );

  const openCertificate = async (path: string) => {
    const { data, error: e } = await supabase.storage.from('certifications').createSignedUrl(path, 300);
    if (e || !data) setError('We couldn’t open that file. Please try again.');
    else Linking.openURL(data.signedUrl);
  };

  if (!account?.is_admin) {
    return <Banner message="This area is only for SafeKinect admins." />;
  }
  if (!queue) {
    return error ? <Banner message={error} /> : <ActivityIndicator color={colors.primary} style={{ marginTop: 48 }} />;
  }

  const total =
    queue.reports.length +
    queue.messages.length +
    queue.certifications.length +
    queue.photos.length +
    queue.video_requests.length +
    queue.reviews.length;

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={colors.primary}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
        />
      }
    >
      <Banner message={error} />
      <Text style={styles.summary}>
        {total === 0 ? 'All caught up. Nothing is waiting for review.' : `${total} item${total === 1 ? '' : 's'} waiting.`}
      </Text>

      <Group title="Reports" count={queue.reports.length}>
        {queue.reports.map((r) => (
          <Item key={r.id}>
            <Text style={styles.itemTitle}>{REASON_LABEL[r.reason] ?? r.reason}</Text>
            <Line label="Reported">{`${person(r.reported)} · reported ${r.times_reported}×`}</Line>
            <Line label="By">{person(r.reporter)}</Line>
            <Line label="When">{when(r.created_at)}</Line>
            {r.details ? <Quote>{r.details}</Quote> : null}
            {r.message ? <Quote label="Reported message">{r.message.body}</Quote> : null}
            {r.review ? <Quote label={`Reported review (${r.review.rating}★)`}>{r.review.comment ?? '(no comment)'}</Quote> : null}
            <Actions>
              <Action label="Resolved" onPress={() => run('admin_resolve_report', { p_report: r.id, p_status: 'resolved' })} />
              <Action label="Dismiss" onPress={() => run('admin_resolve_report', { p_report: r.id, p_status: 'dismissed' })} />
              {r.reported.suspended ? null : (
                <Action label="Put on hold" danger onPress={() => hold(r.reported, `Report: ${r.reason}`)} />
              )}
            </Actions>
          </Item>
        ))}
      </Group>

      <Group title="Flagged and blocked messages" count={queue.messages.length}>
        {queue.messages.map((m) => (
          <Item key={m.id}>
            <Text style={styles.itemTitle}>
              {m.status === 'blocked' ? 'Blocked' : 'Flagged'}: {m.reasons.join(', ')} ({m.source})
            </Text>
            <Quote>{m.body}</Quote>
            <Line label="From">{person(m.sender)}</Line>
            <Line label="To">{person(m.recipient)}</Line>
            <Line label="When">{when(m.created_at)}</Line>
            <Actions>
              <Action label="Reviewed" onPress={() => run('admin_review_message', { p_message: m.id })} />
              {m.sender.suspended ? null : (
                <Action label="Put sender on hold" danger onPress={() => hold(m.sender, 'Flagged message')} />
              )}
            </Actions>
          </Item>
        ))}
      </Group>

      <Group title="Certificates" count={queue.certifications.length}>
        {queue.certifications.map((c) => (
          <Item key={c.id}>
            <Text style={styles.itemTitle}>{c.kind === 'cpr' ? 'CPR' : 'First aid'}</Text>
            <Line label="Sitter">{person(c.user)}</Line>
            <Line label="Uploaded">{when(c.uploaded_at)}</Line>
            <Actions>
              <Action label="View file" onPress={() => openCertificate(c.file_path)} />
              <Action label="Approve" onPress={() => run('admin_review_certification', { p_id: c.id, p_approve: true })} />
              <Action
                label="Reject"
                danger
                onPress={() => run('admin_review_certification', { p_id: c.id, p_approve: false })}
              />
            </Actions>
          </Item>
        ))}
      </Group>

      <Group
        title="Profile photos"
        count={queue.photos.length}
        hint="Sitters: a clear, recent photo of their face. Families: no children’s faces."
      >
        {queue.photos.map((p) => (
          <Item key={p.id}>
            <ProfilePhoto path={p.photo_path} name={p.display_name} style={styles.photo} />
            <Line label={p.role === 'sitter' ? 'Sitter' : 'Family'}>{person(p)}</Line>
            <Actions>
              <Action label="Approve" onPress={() => run('admin_review_photo', { p_user: p.id, p_approve: true })} />
              <Action
                label="Reject"
                danger
                onPress={() =>
                  confirm('Reject this photo?', 'It’s removed from their profile and they’re asked for a new one.', 'Reject', () =>
                    run('admin_review_photo', { p_user: p.id, p_approve: false }),
                  )
                }
              />
            </Actions>
          </Item>
        ))}
      </Group>

      <Group
        title="Video ID requests"
        count={queue.video_requests.length}
        hint="Email them to schedule a short call. On the call, compare their face with their photo ID and profile photo. Don’t keep a copy of the ID or record the call."
      >
        {queue.video_requests.map((v) => (
          <Item key={v.id}>
            <Line label={v.role === 'sitter' ? 'Sitter' : 'Family'}>{person(v)}</Line>
            <Line label="Requested">{when(v.requested_at)}</Line>
            <Actions>
              {v.email ? (
                <Action
                  label="Email"
                  onPress={() =>
                    Linking.openURL(`mailto:${v.email}?subject=${encodeURIComponent('Your SafeKinect video ID check')}`)
                  }
                />
              ) : null}
              <Action label="Mark verified" onPress={() => run('admin_set_video_id', { p_user: v.id, p_verified: true })} />
              <Action label="Decline" danger onPress={() => run('admin_set_video_id', { p_user: v.id, p_verified: false })} />
            </Actions>
          </Item>
        ))}
      </Group>

      <Group title="Reviews waiting for approval" count={queue.reviews.length}>
        {queue.reviews.map((r) => (
          <Item key={r.id}>
            <Stars value={r.rating} size={14} />
            {r.comment ? <Quote>{r.comment}</Quote> : null}
            <Line label="Flagged for">{r.reasons.join(', ') || '—'}</Line>
            <Line label="By">{person(r.reviewer)}</Line>
            <Line label="About">{person(r.reviewee)}</Line>
            <Actions>
              <Action label="Approve" onPress={() => run('admin_review_review', { p_review: r.id, p_approve: true })} />
              <Action label="Hide" danger onPress={() => run('admin_review_review', { p_review: r.id, p_approve: false })} />
            </Actions>
          </Item>
        ))}
      </Group>

      <Group title="Accounts on hold" count={queue.suspended.length}>
        {queue.suspended.map((s) => (
          <Item key={s.id}>
            <Line label="Account">{person(s)}</Line>
            <Line label="Since">{when(s.suspended_at)}</Line>
            {s.reason ? <Line label="Why">{s.reason}</Line> : null}
            <Actions>
              <Action label="Lift hold" onPress={() => run('admin_set_suspended', { p_user: s.id, p_suspended: false })} />
            </Actions>
          </Item>
        ))}
      </Group>
    </ScrollView>
  );
}

function Group({ title, count, hint, children }: { title: string; count: number; hint?: string; children: ReactNode }) {
  return (
    <View style={styles.group}>
      <Text style={styles.groupTitle} accessibilityRole="header">
        {title} ({count})
      </Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      {count === 0 ? <Text style={styles.hint}>Nothing here.</Text> : children}
    </View>
  );
}

function Item({ children }: { children: ReactNode }) {
  return <View style={styles.item}>{children}</View>;
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Text style={styles.line}>
      <Text style={styles.lineLabel}>{label}: </Text>
      {children}
    </Text>
  );
}

function Quote({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <View style={styles.quote}>
      {label ? <Text style={styles.lineLabel}>{label}</Text> : null}
      <Text style={styles.quoteText}>{children}</Text>
    </View>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <View style={styles.actions}>{children}</View>;
}

function Action({ label, onPress, danger }: { label: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.action, danger && styles.actionDanger, pressed && { opacity: 0.7 }]}
    >
      <Text style={[styles.actionText, danger && { color: colors.danger }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 20, paddingBottom: 40 },
  summary: { fontSize: 15, color: colors.muted },
  group: { gap: 10 },
  groupTitle: { fontSize: 18, fontFamily: fonts.heading, color: colors.text },
  hint: { fontSize: 13, color: colors.muted, lineHeight: 18 },
  item: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    gap: 6,
  },
  itemTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  line: { fontSize: 14, color: colors.text, lineHeight: 20 },
  lineLabel: { fontWeight: '600', color: colors.muted },
  quote: { backgroundColor: colors.background, borderRadius: 8, padding: 10, gap: 4 },
  quoteText: { fontSize: 14, color: colors.text, lineHeight: 20 },
  photo: { width: 140, height: 140, borderRadius: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  action: {
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  actionDanger: { borderColor: colors.danger },
  actionText: { color: colors.primary, fontWeight: '600', fontSize: 14 },
});
