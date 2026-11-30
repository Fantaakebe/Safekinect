import { useState } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Text } from '@/components/Text';
import { colors } from '@/theme';
import { usePhotoUrl } from '@/lib/files';
import { initials } from '@/lib/profileOptions';

/** Profile photo, or initials when there's no photo (or it can't load). */
export function ProfilePhoto({ path, name, style }: { path: string | null; name: string; style?: StyleProp<ViewStyle> }) {
  const url = usePhotoUrl(path);
  // Initials scale with the photo, so two wide letters still fit a small avatar.
  const [side, setSide] = useState<number | null>(null);
  const initialsSize = side ? Math.min(Math.max(Math.round(side * 0.36), 14), 52) : 0;
  return (
    <View
      style={[styles.frame, style]}
      onLayout={(e) => setSide(Math.min(e.nativeEvent.layout.width, e.nativeEvent.layout.height))}
    >
      {url ? (
        <Image source={{ uri: url }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityLabel={`Photo of ${name}`} />
      ) : (
        <>
          {/* Two soft shapes over a warm gradient: friendlier than a flat block. Purely decorative. */}
          <View style={[styles.shape, styles.shapeWarm]} pointerEvents="none" />
          <View style={[styles.shape, styles.shapeRose]} pointerEvents="none" />
          <Text
            style={[styles.initials, { fontSize: initialsSize, opacity: side ? 1 : 0 }]}
            numberOfLines={1}
          >
            {initials(name)}
          </Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    // Solid color first, in case gradients aren't supported (older Android or the old architecture).
    backgroundColor: colors.photoPlaceholder,
    backgroundImage: colors.photoGradient,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  shape: { position: 'absolute', aspectRatio: 1, borderRadius: 9999 },
  shapeWarm: { width: '70%', top: '-28%', left: '-22%', backgroundColor: colors.photoShapeWarm },
  shapeRose: { width: '85%', bottom: '-42%', right: '-30%', backgroundColor: colors.photoShapeRose },
  initials: { fontWeight: '700', color: colors.primary },
});
