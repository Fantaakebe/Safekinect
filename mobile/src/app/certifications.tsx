import * as DocumentPicker from 'expo-document-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Banner, Body, Button, Chip, Screen, Section, Title } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { uploadFile } from '@/lib/files';
import { supabase } from '@/lib/supabase';
import type { CertificationKind } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';

const KINDS: { id: CertificationKind; label: string }[] = [
  { id: 'cpr', label: 'CPR' },
  { id: 'first_aid', label: 'First aid' },
];

const MAX_BYTES = 10 * 1024 * 1024;

export default function Certifications() {
  const params = useLocalSearchParams<{ kind?: string }>();
  const { account, refreshAccount } = useAuth();
  const [kind, setKind] = useState<CertificationKind>(params.kind === 'first_aid' ? 'first_aid' : 'cpr');
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  if (!account) return null;

  async function pickAndUpload() {
    if (!account) return;
    setError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp'],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const file = result.assets[0];
      if (file.size && file.size > MAX_BYTES) {
        setError('That file is larger than 10 MB. Please choose a smaller one.');
        return;
      }
      setUploading(true);
      const path = await uploadFile('certifications', account.id, file.uri, file.mimeType ?? 'application/pdf');
      const { error: rpcError } = await supabase.rpc('add_certification', { p_kind: kind, p_file_path: path });
      if (rpcError) throw rpcError;
      await refreshAccount();
      router.back();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setUploading(false);
    }
  }

  return (
    <Screen>
      <Title>Upload a certification</Title>
      <Body muted>
        Upload a photo or PDF of your CPR or first-aid certificate. We review every certificate before the badge
        appears on your profile. The file itself is private.
      </Body>

      <Section title="Which certificate?">
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {KINDS.map((k) => (
            <Chip key={k.id} label={k.label} selected={kind === k.id} onPress={() => setKind(k.id)} />
          ))}
        </View>
      </Section>

      <Banner message={error} />
      <Button label="Choose file and upload" onPress={pickAndUpload} loading={uploading} />
      <Button label="Cancel" variant="link" onPress={() => router.back()} />
    </Screen>
  );
}
