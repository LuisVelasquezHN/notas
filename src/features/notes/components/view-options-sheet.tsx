import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { Chip, Icon, Sheet, Text, type IconName } from '@/components/ui';
import {
  CARD_PREVIEWS,
  CARD_STYLES,
  GRID_COLUMNS,
  NOTES_LAYOUTS,
  useSettingsStore,
  type CardDetails,
  type CardStyle,
  type NotesLayout,
} from '@/stores/settings-store';
import { radius, spacing, useTheme } from '@/theme';

const LAYOUT_ICONS: Record<NotesLayout, IconName> = {
  grid: 'grid',
  list: 'list',
  compact: 'viewCompact',
};

const DETAILS: (keyof CardDetails)[] = ['date', 'tags', 'images'];

/**
 * "Vista": cómo se muestran las notas (cuadrícula, lista o compacta), el estilo de las tarjetas,
 * cuánto texto se ve, las columnas y qué detalles aparecen. Los cambios se ven al momento.
 */
export function ViewOptionsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const layout = useSettingsStore((s) => s.notesLayout);
  const cardStyle = useSettingsStore((s) => s.cardStyle);
  const preview = useSettingsStore((s) => s.cardPreview);
  const columns = useSettingsStore((s) => s.gridColumns);
  const details = useSettingsStore((s) => s.cardDetails);
  const store = useSettingsStore.getState;

  return (
    <Sheet visible={visible} onClose={onClose} title={t('view.title')}>
      <View style={styles.body}>
        <Group label={t('view.layout')}>
          <View style={styles.tiles}>
            {NOTES_LAYOUTS.map((option) => (
              <Tile
                key={option}
                selected={layout === option}
                label={t(`view.layouts.${option}`)}
                onPress={() => store().setNotesLayout(option)}>
                <Icon
                  name={LAYOUT_ICONS[option]}
                  size={24}
                  color={layout === option ? colors.primary : colors.textSecondary}
                />
              </Tile>
            ))}
          </View>
        </Group>

        <Group label={t('view.cardStyle')}>
          <View style={styles.tiles}>
            {CARD_STYLES.map((option) => (
              <Tile
                key={option}
                selected={cardStyle === option}
                label={t(`view.cardStyles.${option}`)}
                onPress={() => store().setCardStyle(option)}>
                <CardSample variant={option} />
              </Tile>
            ))}
          </View>
        </Group>

        <Group label={t('view.preview')}>
          <View style={styles.chips}>
            {CARD_PREVIEWS.map((option) => (
              <Chip
                key={option}
                label={t(`view.previews.${option}`)}
                selected={preview === option}
                onPress={() => store().setCardPreview(option)}
              />
            ))}
          </View>
        </Group>

        {layout === 'grid' ? (
          <Group label={t('view.columns')}>
            <View style={styles.chips}>
              {GRID_COLUMNS.map((option) => (
                <Chip
                  key={option}
                  label={option === 'auto' ? t('view.columnsAuto') : String(option)}
                  selected={columns === option}
                  onPress={() => store().setGridColumns(option)}
                />
              ))}
            </View>
          </Group>
        ) : null}

        <Group label={t('view.show')}>
          {DETAILS.map((detail) => (
            <View key={detail} style={styles.switchRow}>
              <Text style={styles.switchLabel}>{t(`view.details.${detail}`)}</Text>
              <Switch
                accessibilityLabel={t(`view.details.${detail}`)}
                value={details[detail]}
                onValueChange={(value) => store().setCardDetail(detail, value)}
                trackColor={{ true: colors.primary, false: colors.border }}
                thumbColor="#FFFFFF"
                // Solo web (react-native-web): el círculo encendido sería verde azulado.
                {...({ activeThumbColor: '#FFFFFF' } as object)}
              />
            </View>
          ))}
        </Group>
      </View>
    </Sheet>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.group}>
      <Text variant="label" tone="secondary" style={styles.groupLabel}>
        {label}
      </Text>
      {children}
    </View>
  );
}

function Tile({
  label,
  selected,
  onPress,
  children,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-selected={selected}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        {
          borderColor: selected ? colors.primary : colors.border,
          backgroundColor: selected ? colors.surfaceMuted : colors.surface,
        },
        pressed && { opacity: 0.8 },
      ]}>
      <View style={styles.tileArt}>{children}</View>
      <Text variant="label" style={{ color: selected ? colors.text : colors.textSecondary }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Tarjeta en miniatura con el estilo elegido. */
function CardSample({ variant }: { variant: CardStyle }) {
  const { colors, scheme } = useTheme();
  return (
    <View
      style={[
        styles.sample,
        variant === 'filled' && { backgroundColor: colors.surfaceMuted },
        variant === 'outlined' && { borderWidth: 1, borderColor: colors.border },
        variant === 'elevated' && {
          backgroundColor: colors.surface,
          boxShadow:
            scheme === 'dark' ? '0px 3px 8px rgba(0,0,0,0.5)' : '0px 3px 8px rgba(28,28,26,0.14)',
        },
      ]}>
      <View style={[styles.sampleLine, { backgroundColor: colors.textMuted, width: '70%' }]} />
      <View style={[styles.sampleLine, { backgroundColor: colors.border, width: '90%' }]} />
      <View style={[styles.sampleLine, { backgroundColor: colors.border, width: '55%' }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.lg },
  group: { gap: spacing.sm },
  groupLabel: { textTransform: 'uppercase' },
  tiles: { flexDirection: 'row', gap: spacing.sm },
  tile: {
    flex: 1,
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1.5,
  },
  tileArt: { height: 40, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  switchRow: { flexDirection: 'row', alignItems: 'center', minHeight: 40 },
  switchLabel: { flex: 1 },
  sample: {
    width: 52,
    height: 36,
    borderRadius: radius.md,
    padding: 6,
    gap: 4,
    justifyContent: 'center',
  },
  sampleLine: { height: 4, borderRadius: 2 },
});
