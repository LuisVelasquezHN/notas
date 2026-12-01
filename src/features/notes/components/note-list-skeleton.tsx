import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { radius, spacing, useTheme } from '@/theme';

/** Si los datos llegan antes, no se muestra nada (evita un parpadeo en cada carga rápida). */
const SHOW_AFTER_MS = 150;
/** Alturas de las tarjetas de ejemplo: variadas, como las de verdad. */
const HEIGHTS = [132, 88, 164, 104, 72, 140, 96, 120, 80];

type NoteListSkeletonProps = { columns: number };

/**
 * Tarjetas de relleno mientras se cargan las notas y sus datos (imágenes, etiquetas, listas). Sin
 * ellas, la cuadrícula se dibujaba antes de tener esos datos y las tarjetas se amontonaban hasta
 * recolocarse.
 */
export function NoteListSkeleton({ columns }: NoteListSkeletonProps) {
  const { colors } = useTheme();
  const reduceMotion = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const opacity = useSharedValue(1);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!visible || reduceMotion) return;
    opacity.value = withRepeat(withTiming(0.45, { duration: 700 }), -1, true);
  }, [visible, reduceMotion, opacity]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.value }));

  if (!visible) return null;
  const cols = Array.from({ length: columns }, (_, c) =>
    HEIGHTS.filter((_, i) => i % columns === c),
  );
  return (
    <Animated.View
      style={[styles.root, pulse]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      {cols.map((heights, c) => (
        <View key={c} style={styles.column}>
          {heights.map((height, i) => (
            <View key={i} style={[styles.card, { height, backgroundColor: colors.surfaceMuted }]} />
          ))}
        </View>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
  },
  column: { flex: 1, gap: spacing.sm },
  card: { borderRadius: radius.lg },
});
