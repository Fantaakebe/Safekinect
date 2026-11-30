import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Text } from '@/components/Text';
import { SwipeCard } from '@/components/SwipeCard';
import { colors } from '@/theme';
import type { DeckCard } from '@/lib/types';

const SWIPE_THRESHOLD = 110;

type Props = {
  cards: DeckCard[];
  onSwipe: (card: DeckCard, liked: boolean) => void;
  onOpen: (card: DeckCard) => void;
};

type Latest = Pick<Props, 'cards' | 'onSwipe'> & { width: number };

/** The animated position, fly-out animation and pan gesture. Lives outside React state updates. */
function createController() {
  let latest: Latest = { cards: [], onSwipe: () => undefined, width: 400 };
  const position = new Animated.ValueXY();
  let animating = false;
  const springBack = () => Animated.spring(position, { toValue: { x: 0, y: 0 }, friction: 6, useNativeDriver: true }).start();

  const flyOut = (liked: boolean) => {
    const top = latest.cards[0];
    if (!top || animating) return;
    animating = true;
    Animated.timing(position, {
      toValue: { x: (liked ? 1.5 : -1.5) * latest.width, y: 0 },
      duration: 220,
      useNativeDriver: true,
    }).start(() => {
      latest.onSwipe(top, liked);
      position.setValue({ x: 0, y: 0 });
      animating = false;
    });
  };

  const { panHandlers } = PanResponder.create({
    // Only claim clear horizontal drags, so taps still open the profile.
    onMoveShouldSetPanResponder: (_, g) => !animating && Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderMove: (_, g) => position.setValue({ x: g.dx, y: g.dy * 0.2 }),
    onPanResponderRelease: (_, g) => {
      if (g.dx > SWIPE_THRESHOLD || g.vx > 0.8) flyOut(true);
      else if (g.dx < -SWIPE_THRESHOLD || g.vx < -0.8) flyOut(false);
      else springBack();
    },
    onPanResponderTerminate: springBack,
  });

  return {
    position,
    flyOut,
    panHandlers,
    update: (next: Latest) => {
      latest = next;
    },
  };
}

/** Top card follows your finger: right = interested, left = pass. Buttons do the same. */
export function SwipeDeck({ cards, onSwipe, onOpen }: Props) {
  const { width } = useWindowDimensions();
  const [controller] = useState(createController);
  // Give the gesture handlers (created once) the latest props.
  useEffect(() => controller.update({ cards, onSwipe, width }));
  const { position, flyOut, panHandlers } = controller;

  const rotate = position.x.interpolate({ inputRange: [-width, 0, width], outputRange: ['-12deg', '0deg', '12deg'] });
  const likeOpacity = position.x.interpolate({ inputRange: [0, SWIPE_THRESHOLD], outputRange: [0, 1], extrapolate: 'clamp' });
  const passOpacity = position.x.interpolate({ inputRange: [-SWIPE_THRESHOLD, 0], outputRange: [1, 0], extrapolate: 'clamp' });
  const nextScale = position.x.interpolate({
    inputRange: [-width, 0, width],
    outputRange: [1, 0.95, 1],
    extrapolate: 'clamp',
  });

  const [top, next] = cards;

  return (
    <View style={styles.wrap}>
      <View style={styles.stack}>
        {next ? (
          <Animated.View
            key={next.id}
            style={[StyleSheet.absoluteFill, { transform: [{ scale: nextScale }] }]}
            pointerEvents="none"
            importantForAccessibility="no-hide-descendants"
          >
            <SwipeCard card={next} onOpen={() => undefined} />
          </Animated.View>
        ) : null}
        {top ? (
          <Animated.View
            key={top.id}
            style={[StyleSheet.absoluteFill, { transform: [{ translateX: position.x }, { translateY: position.y }, { rotate }] }]}
            {...panHandlers}
          >
            <SwipeCard card={top} onOpen={() => onOpen(top)} />
            <Animated.View style={[styles.stamp, styles.stampLike, { opacity: likeOpacity }]} pointerEvents="none">
              <Text style={[styles.stampText, { color: colors.love }]}>INTERESTED</Text>
            </Animated.View>
            <Animated.View style={[styles.stamp, styles.stampPass, { opacity: passOpacity }]} pointerEvents="none">
              <Text style={[styles.stampText, { color: colors.muted }]}>PASS</Text>
            </Animated.View>
          </Animated.View>
        ) : null}
      </View>

      <View style={styles.actions}>
        <RoundButton icon="close" color={colors.muted} label={`Pass on ${top?.display_name ?? ''}`} onPress={() => flyOut(false)} />
        <RoundButton
          icon="information"
          color={colors.primary}
          small
          label="See full profile"
          onPress={() => top && onOpen(top)}
        />
        <RoundButton
          icon="heart"
          color={colors.love}
          label={`Interested in ${top?.display_name ?? ''}`}
          onPress={() => flyOut(true)}
        />
      </View>
    </View>
  );
}

function RoundButton({
  icon,
  color,
  label,
  small,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  label: string;
  small?: boolean;
  onPress: () => void;
}) {
  const size = small ? 48 : 64;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.round,
        { width: size, height: size, borderRadius: size / 2, borderColor: color },
        pressed && { opacity: 0.7 },
      ]}
    >
      <Ionicons name={icon} size={small ? 24 : 32} color={color} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, gap: 16 },
  stack: { flex: 1 },
  actions: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 28 },
  round: {
    backgroundColor: colors.surface,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stamp: {
    position: 'absolute',
    top: 28,
    borderWidth: 3,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: colors.overlay,
  },
  stampLike: { right: 20, borderColor: colors.love, transform: [{ rotate: '12deg' }] },
  stampPass: { left: 20, borderColor: colors.muted, transform: [{ rotate: '-12deg' }] },
  stampText: { fontSize: 22, fontWeight: '800', letterSpacing: 1 },
});
