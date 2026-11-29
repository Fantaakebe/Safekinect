import { router } from 'expo-router';
import { useState } from 'react';

import { formFromAccount, ProfileForm, saveProfile, SECTIONS, validateAll, type FormState } from '@/components/form/ProfileForm';
import { Banner, Button, Screen } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { useAuth } from '@/providers/AuthProvider';

export default function EditProfile() {
  const { account, refreshAccount } = useAuth();
  const [form, setForm] = useState<FormState | null>(() => (account ? formFromAccount(account) : null));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!account || !form) return null;

  async function onSave() {
    if (!account || !form) return;
    const problem = validateAll(account.role, form);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await saveProfile(account.role, form, account.photo_path);
      await refreshAccount();
      router.back();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen>
      <ProfileForm
        role={account.role}
        userId={account.id}
        displayName={account.role === 'family' ? form.family_name || account.full_name : account.full_name}
        sections={SECTIONS}
        value={form}
        onChange={(patch) => setForm((f) => (f ? { ...f, ...patch } : f))}
        showSectionTitles
      />
      <Banner message={error} />
      <Button label="Save changes" onPress={onSave} loading={saving} />
      <Button label="Cancel" variant="link" onPress={() => router.back()} />
    </Screen>
  );
}
