import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text, TextInput } from '@/components/Text';
import { MessagingLocked } from '@/components/MessagingLocked';
import { Banner } from '@/components/ui';
import { colors } from '@/theme';
import { apiPost } from '@/lib/api';
import { devLog } from '@/lib/async';
import { friendlyError } from '@/lib/errors';
import { openReport } from '@/lib/safety';
import { supabase } from '@/lib/supabase';
import type { ChatMessage } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';

const MAX_LENGTH = 2000;
const COLUMNS = 'id, match_id, sender_id, recipient_id, body, status, notice, created_at';
/** If live updates can't connect, check for new messages this often instead. */
const POLL_MS = 10_000;
/** Within this distance of the bottom, new messages scroll into view automatically. */
const STICK_TO_BOTTOM_PX = 120;

type SendResponse =
  | { status: 'delivered' | 'flagged'; message: ChatMessage; detail: null }
  | { status: 'blocked'; message: null; detail: string };

/** The latest 200 messages, oldest first. */
async function fetchMessages(matchId: string): Promise<ChatMessage[]> {
  // Row-level security returns only this match's visible messages, and only to its two members.
  const { data, error } = await supabase
    .from('messages')
    .select(COLUMNS)
    .eq('match_id', matchId)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return ((data ?? []) as ChatMessage[]).reverse();
}

/** Oldest first (newest at the bottom), without duplicates. */
function mergeMessages(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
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
  const { account, refreshAccount } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);

  const listRef = useRef<FlatList<ChatMessage>>(null);
  // Follow new messages while the user is at the bottom; don't yank them down while they read older ones.
  const stickToBottom = useRef(true);
  const scrolledOnce = useRef(false);

  const scrollToBottom = useCallback(() => {
    if (!stickToBottom.current) return;
    listRef.current?.scrollToEnd({ animated: scrolledOnce.current });
    scrolledOnce.current = true;
  }, []);

  const load = useCallback(
    () =>
      fetchMessages(matchId).then(
        (list) => {
          setError(null);
          setMessages((prev) => mergeMessages(prev ?? [], list));
        },
        (e) => {
          devLog('chat', 'load failed', e);
          setError('We couldn’t load this conversation. Please go back and try again.');
          setMessages((prev) => prev ?? []);
        },
      ),
    [matchId],
  );

  // Re-check messaging access every time the chat opens or you come back to it (e.g. after a safety
  // check), so the screen never shows a stale message box or a stale lock.
  useFocusEffect(
    useCallback(() => {
      refreshAccount().catch(() => undefined);
    }, [refreshAccount]),
  );

  // Initial load + live updates for new messages in this match.
  useEffect(() => {
    load();
    const channel = supabase
      .channel(`chat:${matchId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `match_id=eq.${matchId}` },
        (payload) => {
          const msg = payload.new as Omit<ChatMessage, 'status'> & { status: string };
          // Blocked messages are never shown (row-level security keeps them out of realtime too).
          if (msg.status !== 'delivered' && msg.status !== 'flagged') return;
          setMessages((prev) => mergeMessages(prev ?? [], [msg as ChatMessage]));
        },
      )
      .subscribe((status, err) => {
        devLog('chat', `live updates: ${status}`, err);
        if (status === 'SUBSCRIBED') {
          setLive(true);
          load(); // Catch anything sent between the first load and the subscription starting.
        } else {
          setLive(false);
        }
      });
    return () => {
      supabase.removeChannel(channel);
    };
  }, [matchId, load]);

  // Fallback: if live updates aren't connected, check for new messages every few seconds.
  useEffect(() => {
    if (live) return;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [live, load]);

  // Coming back to the app: pick up anything missed while it was in the background.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => state === 'active' && load());
    return () => sub.remove();
  }, [load]);

  // Opening the keyboard shrinks the list: keep the newest message visible above it.
  useEffect(() => {
    const sub = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => {
      setTimeout(scrollToBottom, 50);
    });
    return () => sub.remove();
  }, [scrollToBottom]);

  if (!account) {
    return (
      <View style={[styles.safe, { paddingTop: 48 }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  const title = name ?? 'Chat';

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    stickToBottom.current = contentSize.height - layoutMeasurement.height - contentOffset.y < STICK_TO_BOTTOM_PX;
  };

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
        stickToBottom.current = true; // Always show your own message.
        setMessages((prev) => mergeMessages(prev ?? [], [result.message]));
      }
    } catch (e) {
      setError(friendlyError(e, 'We couldn’t send that message. Please try again.'));
      // If the server says messaging is locked, show the lock panel with what's missing.
      refreshAccount().catch(() => undefined);
    } finally {
      setSending(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <Stack.Screen
        options={{
          title,
          // iOS 26 blurs scrolling content at the screen edges. Keep it under the header only, so the
          // bottom of the conversation and the message box / lock panel are never blurred.
          scrollEdgeEffects: { top: 'automatic', bottom: 'hidden', left: 'hidden', right: 'hidden' },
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
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 100 : 0}
      >
        {messages === null ? (
          <View style={styles.flex}>
            <ActivityIndicator color={colors.primary} style={{ marginTop: 48 }} />
          </View>
        ) : (
          // A normal (not inverted) list: oldest at the top, newest at the bottom. Inverted lists are drawn
          // upside down, which puts iOS 26's header blur on top of the newest messages.
          <FlatList
            ref={listRef}
            style={styles.flex}
            data={messages}
            keyExtractor={(m) => m.id}
            contentContainerStyle={styles.list}
            onContentSizeChange={scrollToBottom}
            onLayout={scrollToBottom}
            onScroll={onScroll}
            scrollEventThrottle={100}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <View style={styles.empty}>
                <Text style={styles.emptyText}>
                  {account.can_message
                    ? `You matched with ${title}. Say hi, and agree on a time to meet or video call before your first booking.`
                    : `You matched with ${title}. Pass one more safety check below to start chatting.`}
                </Text>
              </View>
            }
            renderItem={({ item }) => (
              <Bubble
                message={item}
                mine={item.sender_id === account.id}
                onReport={() => openReport({ targetId: item.sender_id, name: title, messageId: item.id })}
              />
            )}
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
            <MessagingLocked account={account} />
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Bubble({ message, mine, onReport }: { message: ChatMessage; mine: boolean; onReport: () => void }) {
  // Only the recipient sees the safety notice on a flagged message.
  const showNotice = !mine && message.status === 'flagged' && message.notice;
  // Press and hold someone else's message to report it.
  const onLongPress = mine
    ? undefined
    : () =>
        Alert.alert('Message options', undefined, [
          { text: 'Report this message', style: 'destructive', onPress: onReport },
          { text: 'Cancel', style: 'cancel' },
        ]);
  return (
    <Pressable
      onLongPress={onLongPress}
      delayLongPress={350}
      style={[styles.row, mine ? styles.rowMine : styles.rowTheirs]}
      accessibilityLabel={`${mine ? 'You' : 'They'} said: ${message.body}`}
      accessibilityHint={mine ? undefined : 'Press and hold to report this message'}
      accessibilityActions={mine ? undefined : [{ name: 'longpress', label: 'Report this message' }]}
      onAccessibilityAction={mine ? undefined : onLongPress}
    >
      <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
        <Text style={[styles.body, mine ? styles.bodyMine : styles.bodyTheirs]} selectable>
          {message.body}
        </Text>
      </View>
      {showNotice ? (
        <View style={styles.notice} accessibilityRole="alert">
          <Ionicons name="shield-checkmark" size={16} color={colors.danger} />
          <Text style={styles.noticeText}>{message.notice}</Text>
        </View>
      ) : null}
      <Text style={styles.time}>{timeLabel(message.created_at)}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  // flexGrow + flex-end: a short conversation sits just above the message box, like any chat app.
  list: { padding: 16, gap: 10, flexGrow: 1, justifyContent: 'flex-end' },
  empty: { flex: 1, justifyContent: 'center', padding: 24 },
  emptyText: { fontSize: 15, color: colors.muted, textAlign: 'center', lineHeight: 21 },
  row: { maxWidth: '85%', gap: 4 },
  rowMine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  rowTheirs: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
  bubbleMine: { backgroundColor: colors.primary, borderBottomRightRadius: 4 },
  bubbleTheirs: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderBottomLeftRadius: 4 },
  body: { fontSize: 16, lineHeight: 22 },
  bodyMine: { color: colors.primaryText },
  bodyTheirs: { color: colors.text },
  notice: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: colors.dangerBg,
    borderRadius: 10,
    padding: 10,
    alignItems: 'flex-start',
  },
  noticeText: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.danger },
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
