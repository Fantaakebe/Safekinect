import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import {
  formFromAccount,
  ProfileForm,
  saveProfile,
  SECTION_TITLES,
  SECTIONS,
  validateAll,
  validateSection,
  type FormState,
} from '@/components/form/ProfileForm';
import { Text } from '@/components/Text';
import { Banner, Body, Button, Screen, Title } from '@/components/ui';
import { colors } from '@/theme';
import { friendlyError } from '@/lib/errors';
import { useAuth } from '@/providers/AuthProvider';

/** First-time profile setup: three short pages, saved together at the end. */
export default function ProfileSetup() {
  const { account, refreshAccount, signOut, resetSignIn } = useAuth();
  // Only the user's edits are kept in state; until they edit, the form comes from the account.
  // (Initializing state once from `account` left this screen blank if it mounted before the account loaded.)
  const [edits, setEdits] = useState<FormState | null>(null);
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!account) {
    return (
      <Screen>
        <ActivityIndicator color={colors.primary} size="large" style={{ marginTop: 64 }} />
        <Button label="Back to sign in" variant="link" onPress={resetSignIn} />
      </Screen>
    );
  }
  const form = edits ?? formFromAccount(account);

  const role = account.role;
  const section = SECTIONS[page]!;
  const isLast = page === SECTIONS.length - 1;
  const firstName = account.full_name.split(' ')[0];

  async function next() {
    const problem = validateSection(role, section, form);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    if (!isLast) {
      setPage(page + 1);
      return;
    }
    const anyProblem = validateAll(role, form);
    if (anyProblem) {
      setError(anyProblem);
      return;
    }
    setSaving(true);
    try {
      await saveProfile(role, form, account!.photo_path);
      // Once the profile is complete, the app moves to the main tabs automatically.
      await refreshAccount();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setSaving(false);
    }
  }

  // key={page} remounts the scroll view so each page starts at the top.
  return (
    <Screen key={page}>
      <Text style={styles.step}>
        Step {page + 1} of {SECTIONS.length}
      </Text>
      <View style={styles.progress}>
        {SECTIONS.map((s, i) => (
          <View key={s} style={[styles.progressBar, i <= page && styles.progressBarOn]} />
        ))}
      </View>
      <Title>{SECTION_TITLES[role][section]}</Title>
      {page === 0 ? (
        <Body muted>
          Welcome, {firstName}! Let’s set up your {role === 'sitter' ? 'sitter' : 'family'} profile. It takes about
          three minutes.
        </Body>
      ) : null}

      <ProfileForm
        role={role}
        userId={account.id}
        displayName={role === 'family' ? form.family_name || account.full_name : account.full_name}
        sections={[section]}
        value={form}
        onChange={(patch) => setEdits((f) => ({ ...(f ?? form), ...patch }))}
      />

      <Banner message={error} />
      <Button label={isLast ? 'Finish' : 'Next'} onPress={next} loading={saving} />
      {page > 0 ? (
        <Button
          label="Back"
          variant="secondary"
          onPress={() => {
            setError(null);
            setPage(page - 1);
          }}
        />
      ) : (
        <Button label="Sign out" variant="link" onPress={signOut} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  step: { fontSize: 14, color: colors.muted, fontWeight: '600' },
  progress: { flexDirection: 'row', gap: 6 },
  progressBar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.border },
  progressBarOn: { backgroundColor: colors.primary },
});
