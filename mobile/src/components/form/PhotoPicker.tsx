import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ProfilePhoto } from '@/components/ProfilePhoto';
import { Banner, Button } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { uploadFile } from '@/lib/files';

type Props = {
  userId: string;
  name: string;
  value: string | null;
  onChange: (path: string) => void;
};

/** Picks a photo, uploads it right away, and reports the storage path. */
export function PhotoPicker({ userId, name, value, onChange }: Props) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick() {
    setError(null);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.7,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      setUploading(true);
      const path = await uploadFile('profile-photos', userId, asset.uri, asset.mimeType ?? 'image/jpeg');
      onChange(path);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setUploading(false);
    }
  }

  return (
    <View style={{ gap: 10 }}>
      <ProfilePhoto path={value} name={name} style={styles.preview} />
      <Banner message={error} />
      <Button
        label={value ? 'Change photo' : 'Choose a photo'}
        variant="secondary"
        onPress={pick}
        loading={uploading}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { width: '100%', aspectRatio: 4 / 3, borderRadius: 14 },
});
