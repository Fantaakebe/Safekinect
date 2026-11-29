import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Banner, Button, colors } from '@/components/ui';
import { apiPost } from '@/lib/api';
import { friendlyError } from '@/lib/errors';
import { messagingStatus } from '@/lib/messaging';
import { supabase } from '@/lib/supabase';
import type { ChatMessage } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';

const MAX_LENGTH = 2000;
const COLUMNS = 'id, match_id, sender_id, recipient_id, body, status, notice, created_at';

type SendResponse =
  | { status: 'delivered' | 'flagged'; message: ChatMessage; detail: null }
  | { status: 'blocked'; message: null; detail: string };

async function fetchMessages(matchId: string): Promise<ChatMessage[]> {
  // Row-level security returns only this match's visible messages, and only to its two members.
  const { data, error } = await supabase
    .from('messages')
    .select(COLUMNS)
    .eq('match_id', matchId)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as ChatMessage[];
}

/** Newest first (the list is inverted), without duplicates. */
function addMessage(list: ChatMessage[], msg: ChatMessage): ChatMessage[] {
  if (list.some((m) => m.id === msg.id)) return list;
  return [msg, ...list].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function timeLabel(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export default function Chat() {
  const { matchId, otherId, name } = useLocalSearchParams<{ matchId: string; otherId?: string; name?: string }>();
  const { account } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetchMessages(matchId).then(
        (list) => {
          setError(null);
          setMessages(list);
        },
        () => {
          setError('We couldn’t load this conversation. Please go back and try again.');
          setMessages((prev) => prev ?? []);
        },
      ),
    [matchId],
  );

  useEffect(() => {
    load();
    // Live updates: new messages in this match appear without refreshing.
    const channel = supabase
      .channel(`chat:${matchId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `match_id=eq.${matchId}` },
        (payload) => {
          const msg = payload.new as Omit<ChatMessage, 'status'> & { status: string };
          // Blocked messages are never shown (row-level security keeps them out of realtime too).
          if (msg.status !== 'delivered' && msg.status !== 'flagged') return;
          setMessages((prev) => addMessage(prev ?? [], msg as ChatMessage));
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [matchId, load]);

  if (!account) return null;
  const title = name ?? 'Chat';

  const onSend = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      const result = await apiPost<SendResponse>(`/matches/${matchId}/messages`, { body });
      if (result.status === 'blocked') {
        // Keep the draft so they can see what was stopped.
        setError(result.detail);
      } else {
        setDraft('');
        setMessages((prev) => addMessage(prev ?? [], result.message));
      }
    } catch (e) {
      setError(friendlyError(e, 'We couldn’t send that message. Please try again.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <Stack.Screen
        options={{
          title,
          headerRight: otherId
            ? () => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`View ${title}’s profile`}
                  hitSlop={10}
                  onPress={() => router.push({ pathname: '/profile/[id]', params: { id: otherId, matchId } })}
                >
                  <Ionicons name="person-circle-outline" size={26} color={colors.primary} />
                </Pressable>
              )
            : undefined,
        }}
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 100 : 0}
      >
        {messages === null ? (
          <ActivityIndicator color={colors.primary} style={{ marginTop: 48 }} />
        ) : (
          <FlatList
            inverted
            data={messages}
            keyExtractor={(m) => m.id}
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Text style={styles.emptyText}>
                  You matched with {title}. Say hi, and agree on a time to meet or video call before your first booking.
                </Text>
              </View>
            }
            renderItem={({ item }) => <Bubble message={item} mine={item.sender_id === account.id} />}
          />
        )}

        <View style={styles.footer}>
          <Banner message={error} />
          {account.can_message ? (
            <View style={styles.composer}>
              <TextInput
                style={styles.input}
                value={draft}
                onChangeText={setDraft}
                placeholder="Message"
                placeholderTextColor={colors.muted}
                multiline
                maxLength={MAX_LENGTH}
                accessibilityLabel="Message"
              />
              <Pressable
                onPress={onSend}
                disabled={!draft.trim() || sending}
                accessibilityRole="button"
                accessibilityLabel="Send message"
                style={[styles.send, (!draft.trim() || sending) && { opacity: 0.4 }]}
              >
                {sending ? (
                  <ActivityIndicator color={colors.primaryText} />
                ) : (
                  <Ionicons name="arrow-up" size={22} color={colors.primaryText} />
                )}
              </Pressable>
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              <Banner tone="info" message={messagingStatus(account)} />
              <Button label="Go to safety checks" variant="secondary" onPress={() => router.navigate('/profile')} />
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Bubble({ message, mine }: { message: ChatMessage; mine: boolean }) {
  // Only the recipient sees the safety notice on a flagged message.
  const showNotice = !mine && message.status === 'flagged' && message.notice;
  return (
    <View style={[styles.row, mine ? styles.rowMine : styles.rowTheirs]}>
      <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
        <Text style={[styles.body, mine && { color: colors.primaryText }]}>{message.body}</Text>
      </View>
      {showNotice ? (
        <View style={styles.notice} accessibilityRole="alert">
          <Ionicons name="shield-checkmark" size={16} color={colors.warning} />
          <Text style={styles.noticeText}>{message.notice}</Text>
        </View>
      ) : null}
      <Text style={styles.time}>{timeLabel(message.created_at)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  list: { padding: 16, gap: 10, flexGrow: 1 },
  empty: { flex: 1, justifyContent: 'center', padding: 24, transform: [{ scaleY: -1 }] },
  emptyText: { fontSize: 15, color: colors.muted, textAlign: 'center', lineHeight: 21 },
  row: { maxWidth: '85%', gap: 4 },
  rowMine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  rowTheirs: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
  bubbleMine: { backgroundColor: colors.primary, borderBottomRightRadius: 4 },
  bubbleTheirs: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderBottomLeftRadius: 4 },
  body: { fontSize: 16, lineHeight: 22, color: colors.text },
  notice: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: colors.warningBg,
    borderRadius: 10,
    padding: 10,
    alignItems: 'flex-start',
  },
  noticeText: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.warning },
  time: { fontSize: 11, color: colors.muted },
  footer: {
    padding: 12,
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 21,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.background,
  },
  send: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
