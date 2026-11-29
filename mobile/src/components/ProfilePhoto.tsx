import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors } from '@/components/ui';
import { usePhotoUrl } from '@/lib/files';
import { initials } from '@/lib/profileOptions';

/** Profile photo, or initials when there's no photo (or it can't load). */
export function ProfilePhoto({ path, name, style }: { path: string | null; name: string; style?: StyleProp<ViewStyle> }) {
  const url = usePhotoUrl(path);
  return (
    <View style={[styles.frame, style]}>
      {url ? (
        <Image source={{ uri: url }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityLabel={`Photo of ${name}`} />
      ) : (
        <Text style={styles.initials}>{initials(name)}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    backgroundColor: '#DCE8E4',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  initials: { fontSize: 40, fontWeight: '700', color: colors.primary },
});
