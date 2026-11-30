import Ionicons from "@expo/vector-icons/Ionicons";
import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from "react-native";

import { Text } from "@/components/Text";
import { neighborhoodText } from "@/components/ProfileCardView";
import { ProfilePhoto } from "@/components/ProfilePhoto";
import { Stars } from "@/components/Stars";
import { Banner, Button } from "@/components/ui";
import { colors, fonts } from "@/theme";
import { friendlyError } from "@/lib/errors";
import { signedPhotoUrls } from "@/lib/files";
import { supabase } from "@/lib/supabase";
import type { Match, ReviewWindow } from "@/lib/types";
import { useAuth } from "@/providers/AuthProvider";

async function fetchMatches(): Promise<{
  list: Match[];
  windows: ReviewWindow[];
}> {
  const [matches, ended] = await Promise.all([
    supabase.rpc("get_my_matches"),
    supabase.rpc("get_review_windows"),
  ]);
  if (matches.error) throw matches.error;
  const list = (matches.data ?? []) as Match[];
  // Ended matches are a bonus: if they fail to load, still show the matches.
  const windows = ended.error ? [] : ((ended.data ?? []) as ReviewWindow[]);
  await signedPhotoUrls(
    [
      ...list.map((m) => m.card.photo_path),
      ...windows.map((w) => w.person.photo_path),
    ].filter((p): p is string => !!p),
  ).catch(() => undefined);
  return { list, windows };
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function openReview(
  matchId: string,
  name: string,
  myReview: Match["meetup"]["my_review"],
) {
  router.push({
    pathname: "/review",
    params: {
      matchId,
      name,
      ...(myReview
        ? { rating: String(myReview.rating), comment: myReview.comment ?? "" }
        : {}),
    },
  });
}

function matchedWhen(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "Matched today";
  if (days === 1) return "Matched yesterday";
  if (days < 7) return `Matched ${days} days ago`;
  return `Matched ${new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

/** Admin accounts don't use this tab; send them to the Admin tab. */
export default function MatchesTab() {
  const { account } = useAuth();
  if (account?.is_admin) return <Redirect href="/admin" />;
  return <Matches />;
}

function Matches() {
  const { account } = useAuth();
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [windows, setWindows] = useState<ReviewWindow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    () =>
      fetchMatches().then(
        ({ list, windows: ended }) => {
          setError(null);
          setMatches(list);
          setWindows(ended);
        },
        () => {
          setError("We couldn’t load your matches. Pull down to try again.");
          setMatches((prev) => prev ?? []);
        },
      ),
    [],
  );

  // Reload whenever the tab is opened, so new matches and unmatches show up.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (!account) return null;
  if (matches === null)
    return (
      <ActivityIndicator color={colors.primary} style={{ marginTop: 48 }} />
    );

  return (
    <FlatList
      data={matches}
      keyExtractor={(m) => m.match_id}
      contentContainerStyle={styles.list}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={colors.primary}
        />
      }
      ListHeaderComponent={
        <View style={{ gap: 8, marginBottom: 8 }}>
          <Banner message={error} />
          {windows.length > 0 ? <EndedMatches windows={windows} /> : null}
          {matches.length > 0 ? (
            <Banner
              tone="info"
              message="Tap a match to chat. Every message is checked for common scams, and you’ll see a warning if something looks off."
            />
          ) : null}
        </View>
      }
      ListEmptyComponent={
        !error && windows.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons
              name="heart-outline"
              size={40}
              color={colors.love}
              style={{ alignSelf: "center" }}
            />
            <Text style={styles.emptyTitle}>No matches yet</Text>
            <Text style={styles.emptyBody}>
              When you and a {account.role === "family" ? "sitter" : "family"}{" "}
              are both interested, you’ll see them here.
            </Text>
            <Button
              label="Start swiping"
              onPress={() => router.navigate("/")}
            />
          </View>
        ) : undefined
      }
      renderItem={({ item }) => (
        <View style={styles.card}>
          <Pressable
            onPress={() =>
              router.push({
                pathname: "/chat/[matchId]",
                params: {
                  matchId: item.match_id,
                  otherId: item.card.id,
                  name: item.card.display_name,
                },
              })
            }
            accessibilityRole="button"
            accessibilityLabel={`Chat with ${item.card.display_name}, ${neighborhoodText(item.card)}`}
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]}
          >
            <ProfilePhoto
              path={item.card.photo_path}
              name={item.card.display_name}
              style={styles.avatar}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.name} numberOfLines={1}>
                {item.card.display_name}
              </Text>
              {item.last_message ? (
                <Text style={styles.meta} numberOfLines={1}>
                  {item.last_message.from_me ? "You: " : ""}
                  {item.last_message.body}
                </Text>
              ) : (
                <>
                  <Text style={styles.meta} numberOfLines={1}>
                    {neighborhoodText(item.card)}
                  </Text>
                  <Text style={styles.when}>
                    {matchedWhen(item.matched_at)} · Say hi!
                  </Text>
                </>
              )}
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.muted} />
          </Pressable>
          <Meetup match={item} onChanged={load} onError={setError} />
        </View>
      )}
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
    />
  );
}

/** "Did you meet up?" and, once you both say yes, your review. */
function Meetup({
  match,
  onChanged,
  onError,
}: {
  match: Match;
  onChanged: () => void;
  onError: (m: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const { meetup, card } = match;
  const name = card.display_name;

  const review = () => openReview(match.match_id, name, meetup.my_review);

  const answer = async (met: boolean) => {
    setBusy(true);
    const { data, error } = await supabase.rpc("answer_meetup", {
      p_match: match.match_id,
      p_met: met,
    });
    setBusy(false);
    if (error) {
      onError(friendlyError(error, "We couldn’t save that. Please try again."));
      return;
    }
    onChanged();
    if ((data as { both_met: boolean } | null)?.both_met) review();
  };

  if (meetup.ask) {
    return (
      <View style={styles.meetup}>
        <Text style={styles.meetupText}>Did you meet up with {name}?</Text>
        <View style={styles.meetupButtons}>
          <Pressable
            onPress={() => answer(true)}
            disabled={busy}
            accessibilityRole="button"
            style={[styles.pill, styles.pillPrimary]}
          >
            <Text style={styles.pillPrimaryText}>Yes, we met</Text>
          </Pressable>
          <Pressable
            onPress={() => answer(false)}
            disabled={busy}
            accessibilityRole="button"
            style={styles.pill}
          >
            <Text style={styles.pillText}>Not yet</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  if (meetup.my_review) {
    return (
      <View style={[styles.meetup, styles.meetupRow]}>
        <Text style={styles.meetupText}>Your review:</Text>
        <Stars value={meetup.my_review.rating} size={14} />
        {meetup.my_review.status === "pending" ? (
          <Text style={styles.meetupNote}>Waiting for approval</Text>
        ) : null}
        <Pressable
          onPress={review}
          accessibilityRole="button"
          hitSlop={8}
          style={{ marginLeft: "auto" }}
        >
          <Text style={styles.link}>Edit</Text>
        </Pressable>
      </View>
    );
  }
  if (meetup.both_met) {
    return (
      <View style={[styles.meetup, styles.meetupRow]}>
        <Text style={[styles.meetupText, { flex: 1 }]}>
          You both met up. How did it go?
        </Text>
        <Pressable
          onPress={review}
          accessibilityRole="button"
          style={[styles.pill, styles.pillPrimary]}
        >
          <Text style={styles.pillPrimaryText}>Leave a review</Text>
        </Pressable>
      </View>
    );
  }
  if (meetup.my_answer === true) {
    return (
      <View style={styles.meetup}>
        <Text style={styles.meetupNote}>
          Waiting for {name} to confirm you met. Then you can review each other.
        </Text>
      </View>
    );
  }
  return null;
}

/** Matches that ended after you both met: you can still review each other for 14 days. */
function EndedMatches({ windows }: { windows: ReviewWindow[] }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.sectionTitle}>Ended matches you can review</Text>
      {windows.map((w) => {
        const name = w.person.display_name;
        return (
          <View key={w.match_id} style={[styles.card, styles.row]}>
            <ProfilePhoto
              path={w.person.photo_path}
              name={name}
              style={styles.smallAvatar}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.name} numberOfLines={1}>
                {name}
              </Text>
              {w.my_review ? (
                <View style={styles.meetupRow}>
                  <Stars value={w.my_review.rating} size={14} />
                  {w.my_review.status === "pending" ? (
                    <Text style={styles.meetupNote}>Waiting for approval</Text>
                  ) : null}
                </View>
              ) : null}
              <Text style={styles.meetupNote}>
                You can {w.my_review ? "edit your review" : "leave a review"}{" "}
                until {shortDate(w.review_until)}.
              </Text>
            </View>
            <Pressable
              onPress={() => openReview(w.match_id, name, w.my_review)}
              accessibilityRole="button"
              accessibilityLabel={
                w.my_review
                  ? `Edit your review of ${name}`
                  : `Leave a review for ${name}`
              }
              style={
                w.my_review ? styles.pill : [styles.pill, styles.pillPrimary]
              }
            >
              <Text
                style={w.my_review ? styles.pillText : styles.pillPrimaryText}
              >
                {w.my_review ? "Edit" : "Review"}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  sectionTitle: { fontSize: 17, fontFamily: fonts.heading, color: colors.text },
  smallAvatar: { width: 48, height: 48, borderRadius: 24 },
  list: { padding: 16, paddingBottom: 32 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 12,
  },
  meetup: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  meetupRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  meetupText: { fontSize: 14, color: colors.text, fontWeight: "600" },
  meetupNote: { fontSize: 13, color: colors.muted },
  meetupButtons: { flexDirection: "row", gap: 8 },
  pill: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  pillPrimary: { backgroundColor: colors.primary },
  pillText: { color: colors.primary, fontWeight: "600", fontSize: 14 },
  pillPrimaryText: {
    color: colors.primaryText,
    fontWeight: "600",
    fontSize: 14,
  },
  link: { color: colors.primary, fontWeight: "600", fontSize: 14 },
  avatar: { width: 60, height: 60, borderRadius: 30 },
  name: { fontSize: 18, fontFamily: fonts.heading, color: colors.text },
  meta: { fontSize: 14, color: colors.muted },
  when: { fontSize: 13, color: colors.primary },
  empty: { gap: 10, marginTop: 40 },
  emptyTitle: {
    fontSize: 20,
    fontFamily: fonts.heading,
    color: colors.text,
    textAlign: "center",
  },
  emptyBody: {
    fontSize: 15,
    color: colors.muted,
    textAlign: "center",
    lineHeight: 21,
    marginBottom: 8,
  },
});
