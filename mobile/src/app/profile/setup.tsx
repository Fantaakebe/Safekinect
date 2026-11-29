import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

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
import { Banner, Body, Button, colors, Screen, Title } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { useAuth } from '@/providers/AuthProvider';

/** First-time profile setup: three short pages, saved together at the end. */
export default function ProfileSetup() {
  const { account, refreshAccount, signOut } = useAuth();
  const [form, setForm] = useState<FormState | null>(() => (account ? formFromAccount(account) : null));
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!account || !form) return null;

  const role = account.role;
  const section = SECTIONS[page]!;
  const isLast = page === SECTIONS.length - 1;
  const firstName = account.full_name.split(' ')[0];

  async function next() {
    if (!form) return;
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
        onChange={(patch) => setForm((f) => (f ? { ...f, ...patch } : f))}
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
