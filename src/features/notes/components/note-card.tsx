import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, Text } from '@/components/ui';
import type { Note, Tag } from '@/db/schema';
import type { AttachmentCounts } from '@/features/attachments/repository';
import { resolveUri } from '@/features/attachments/storage';
import type { ChecklistPreviewItem } from '@/features/checklist/repository';
import { ReminderChip } from '@/features/reminders/components/reminder-chip';
import { HighlightedText } from '@/features/search/components/highlighted-text';
import { matchSnippet } from '@/features/search/highlight';
import { TagPill } from '@/features/tags/components/tag-pill';
import { formatRelativeDate } from '@/lib/dates';
import { useSettingsStore, type CardPreview, type NotesLayout } from '@/stores/settings-store';
import { radius, spacing, useTheme } from '@/theme';

/** Líneas de texto (o ítems de una lista) de la vista previa, según la vista y la preferencia. */
const PREVIEW_LINES: Record<NotesLayout, Record<CardPreview, number>> = {
  grid: { short: 3, medium: 8, long: 14 },
  list: { short: 2, medium: 3, long: 6 },
  compact: { short: 1, medium: 1, long: 2 },
};
/** Lado de la miniatura en la vista compacta. */
const COMPACT_THUMB = 48;
/** Etiquetas visibles en la tarjeta; el resto se resume en "+N". */
const PREVIEW_TAGS = 3;
/** Altura máxima de la miniatura (en la lista compacta, más baja). */
const THUMB_MAX_HEIGHT = 220;
const THUMB_MAX_HEIGHT_COMPACT = 140;

export type CardImage = { localUri: string; width: number | null; height: number | null };

type NoteCardProps = {
  note: Note;
  items?: ChecklistPreviewItem[];
  tags?: Tag[];
  /** Primera imagen adjunta (miniatura arriba de la tarjeta). */
  image?: CardImage;
  /** Número de adjuntos por tipo. */
  attachments?: AttachmentCounts;
  /** Próximo recordatorio activo de la nota (o de sus ítems). */
  reminder?: { fireAt: number; recurring: boolean };
  /** Hora actual, para marcar los recordatorios vencidos. */
  now?: number;
  /** Línea inferior (fecha, días en la papelera…). */
  meta?: string;
  /** Vista de la lista: cambia la forma de la tarjeta (`compact`: una fila). */
  layout?: NotesLayout;
  /** Palabras buscadas: se resaltan y la vista previa empieza en la primera coincidencia. */
  highlight?: string[];
  /** Marcada en selección múltiple. */
  selected?: boolean;
  /** Sin `onPress` la tarjeta no gestiona toques (p. ej. dentro de la lista reordenable). */
  onPress?: () => void;
  onLongPress?: () => void;
};

export function NoteCard({
  note,
  items = [],
  tags = [],
  image: imageProp,
  attachments,
  reminder,
  now,
  meta,
  layout = 'grid',
  highlight,
  selected = false,
  onPress,
  onLongPress,
}: NoteCardProps) {
  const { colors, noteColor, scheme } = useTheme();
  const { t } = useTranslation();
  const cardStyle = useSettingsStore((s) => s.cardStyle);
  const previewLength = useSettingsStore((s) => s.cardPreview);
  const details = useSettingsStore((s) => s.cardDetails);
  const compact = layout !== 'grid';
  const lines = PREVIEW_LINES[layout][previewLength];
  const showTags = details.tags ? tags : [];
  // La fecha (de la última edición) va donde no haya otra línea inferior (p. ej. en la papelera).
  const footerText =
    meta ??
    (details.date && now !== undefined ? formatRelativeDate(note.updatedAt, now, t) : undefined);
  const hasTitle = note.title.trim().length > 0;
  const isChecklist = note.type === 'checklist';
  // Bloqueada: solo título, etiquetas y recordatorio; nada del contenido ni de los adjuntos.
  const locked = note.isLocked;
  const image = locked || !details.images ? undefined : imageProp;
  const pending = items.filter((i) => !i.isChecked);
  const done = items.length - pending.length;
  // Si quedan pendientes se muestran solo esos; si todo está hecho, los completados.
  const shown = pending.length > 0 ? pending : items;
  const preview = shown.slice(0, Math.max(lines, 2));
  const footer = [
    shown.length > preview.length ? t('card.more', { count: shown.length - preview.length }) : null,
    pending.length > 0 && done > 0 ? t('card.completed', { count: done }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const imageCount = locked ? 0 : (attachments?.image ?? 0);
  const audioCount = locked ? 0 : (attachments?.audio ?? 0);
  const isEmpty =
    !locked &&
    !hasTitle &&
    !image &&
    audioCount === 0 &&
    (isChecklist ? items.length === 0 : !note.contentText.trim());
  const thumbRatio = image?.width && image.height ? image.width / image.height : 4 / 3;

  // Relleno: fondo suave sin borde. Con borde: el de siempre. Elevada: sombra, sin borde.
  const plain = note.color === 'default';
  const background = cardStyle === 'filled' && plain ? colors.surfaceMuted : noteColor(note.color);
  const border = selected
    ? colors.primary
    : cardStyle === 'outlined' && plain
      ? colors.border
      : cardStyle === 'elevated' && scheme === 'dark' && plain
        ? colors.border
        : 'transparent';
  const shadow = cardStyle === 'elevated' ? (scheme === 'dark' ? SHADOW_DARK : SHADOW) : null;
  const containerStyle = [
    styles.card,
    layout === 'compact' && styles.compactCard,
    { backgroundColor: background, borderColor: border },
    shadow,
    selected && styles.selected,
  ];

  const icons = (
    <>
      {note.isFavorite ? <Icon name="starFill" size={14} color={colors.primary} /> : null}
      {locked ? <Icon name="lock" size={14} color={colors.textSecondary} /> : null}
      {note.isPinned ? <Icon name="pinFill" size={14} color={colors.textSecondary} /> : null}
      {selected ? <Icon name="checkboxChecked" size={18} color={colors.primary} /> : null}
    </>
  );
  const previewText = locked
    ? t('card.locked')
    : isChecklist
      ? items
          .map((i) => i.text)
          .filter(Boolean)
          .join(' · ')
      : note.contentText.trim();

  const compactContent = (
    <>
      {image ? (
        <Image
          source={{ uri: resolveUri(image.localUri) }}
          style={[styles.compactThumb, { backgroundColor: colors.surfaceMuted }]}
          contentFit="cover"
          recyclingKey={note.id}
          transition={100}
        />
      ) : null}
      <View style={styles.compactBody}>
        <HighlightedText variant="bodyStrong" numberOfLines={1} terms={highlight}>
          {hasTitle ? note.title : t('card.untitled')}
        </HighlightedText>
        {previewText ? (
          <HighlightedText
            variant="caption"
            tone="secondary"
            numberOfLines={lines}
            terms={highlight}>
            {highlight?.length ? matchSnippet(previewText, highlight) : previewText}
          </HighlightedText>
        ) : null}
        {showTags.length > 0 || reminder ? (
          <View style={styles.compactTags}>
            {showTags.slice(0, PREVIEW_TAGS).map((tag) => (
              <TagPill key={tag.id} tag={tag} onCard />
            ))}
            {reminder && now !== undefined && note.deletedAt === null ? (
              <ReminderChip
                fireAt={reminder.fireAt}
                recurring={reminder.recurring}
                now={now}
                compact
              />
            ) : null}
          </View>
        ) : null}
      </View>
      <View style={styles.compactSide}>
        <View style={styles.compactIcons}>
          {icons}
          {audioCount > 0 ? <Icon name="mic" size={14} color={colors.textSecondary} /> : null}
        </View>
        {footerText ? (
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {footerText}
          </Text>
        ) : null}
      </View>
    </>
  );

  const content = (
    <>
      {image ? (
        <View style={styles.thumbWrap}>
          <Image
            source={{ uri: resolveUri(image.localUri) }}
            style={[
              styles.thumb,
              {
                aspectRatio: Math.max(thumbRatio, 0.75),
                maxHeight: compact ? THUMB_MAX_HEIGHT_COMPACT : THUMB_MAX_HEIGHT,
                backgroundColor: colors.surfaceMuted,
              },
            ]}
            contentFit="cover"
            recyclingKey={note.id}
            transition={100}
          />
          {imageCount > 1 ? (
            <View style={styles.thumbBadge}>
              <Text variant="label" style={styles.thumbBadgeText}>
                +{imageCount - 1}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {hasTitle || note.isPinned || note.isFavorite || locked || selected ? (
        <View style={styles.header}>
          <HighlightedText
            variant="bodyStrong"
            numberOfLines={2}
            style={styles.title}
            terms={highlight}>
            {note.title}
          </HighlightedText>
          {icons}
        </View>
      ) : null}

      {locked ? (
        <Text tone="muted" style={styles.empty}>
          {t('card.locked')}
        </Text>
      ) : isChecklist ? (
        <View style={styles.items}>
          {preview.map((item) => (
            <View key={item.id} style={[styles.item, item.indent > 0 && styles.itemIndented]}>
              <Icon
                name={item.isChecked ? 'checkboxChecked' : 'checkbox'}
                size={14}
                color={colors.textSecondary}
              />
              <HighlightedText
                tone={item.isChecked ? 'muted' : 'secondary'}
                numberOfLines={1}
                style={[styles.itemText, item.isChecked && styles.checked]}
                terms={highlight}>
                {item.text || ' '}
              </HighlightedText>
            </View>
          ))}
          {footer ? (
            <Text variant="caption" tone="muted">
              {footer}
            </Text>
          ) : null}
        </View>
      ) : note.contentText.trim() ? (
        <HighlightedText tone="secondary" numberOfLines={lines} terms={highlight}>
          {highlight?.length
            ? matchSnippet(note.contentText.trim(), highlight)
            : note.contentText.trim()}
        </HighlightedText>
      ) : null}

      {isEmpty ? (
        <Text tone="muted" style={styles.empty}>
          {t('card.empty')}
        </Text>
      ) : null}

      {audioCount > 0 ? (
        <View style={styles.audio}>
          <Icon name="mic" size={14} color={colors.textSecondary} />
          <Text variant="caption" tone="secondary">
            {t('card.voiceNotes', { count: audioCount })}
          </Text>
        </View>
      ) : null}

      {showTags.length > 0 ? (
        <View style={styles.tags}>
          {showTags.slice(0, PREVIEW_TAGS).map((tag) => (
            <TagPill key={tag.id} tag={tag} onCard />
          ))}
          {showTags.length > PREVIEW_TAGS ? (
            <Text variant="caption" tone="muted">
              +{showTags.length - PREVIEW_TAGS}
            </Text>
          ) : null}
        </View>
      ) : null}

      {reminder && now !== undefined && note.deletedAt === null ? (
        <ReminderChip fireAt={reminder.fireAt} recurring={reminder.recurring} now={now} compact />
      ) : null}

      {footerText ? (
        <Text variant="caption" tone="muted">
          {footerText}
        </Text>
      ) : null}
    </>
  );

  const label = [
    note.title || t('card.untitled'),
    note.isPinned ? t('card.a11yPinned') : null,
    note.isFavorite ? t('card.a11yFavorite') : null,
    locked ? t('card.a11yLocked') : null,
    reminder ? t('card.a11yReminder') : null,
    imageCount > 0 ? t('card.a11yImages', { count: imageCount }) : null,
    audioCount > 0 ? t('card.a11yVoice') : null,
  ]
    .filter(Boolean)
    .join(', ');

  const body = layout === 'compact' ? compactContent : content;

  if (!onPress) {
    return (
      <View accessible accessibilityLabel={label} aria-selected={selected} style={containerStyle}>
        {body}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-selected={selected}
      accessibilityHint={t('card.a11yHint')}
      testID="note-card"
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      style={(state) => {
        // `hovered` solo existe en web (ratón): la tarjeta se levanta un poco.
        const hovered = (state as { hovered?: boolean }).hovered;
        return [
          containerStyle,
          hovered && !selected && (cardStyle === 'elevated' ? styles.liftedMore : styles.lifted),
          hovered &&
            !selected &&
            cardStyle === 'outlined' &&
            plain && {
              borderColor: colors.textMuted,
            },
          state.pressed && styles.pressed,
        ];
      }}>
      {body}
    </Pressable>
  );
}

const SHADOW = {
  boxShadow: '0px 1px 2px rgba(28, 28, 26, 0.06), 0px 6px 16px rgba(28, 28, 26, 0.07)',
};
const SHADOW_DARK = { boxShadow: '0px 6px 18px rgba(0, 0, 0, 0.45)' };

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  compactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  compactThumb: { width: COMPACT_THUMB, height: COMPACT_THUMB, borderRadius: radius.md },
  compactBody: { flex: 1, gap: 2 },
  compactTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xxs,
  },
  compactSide: { alignItems: 'flex-end', gap: spacing.xxs, maxWidth: 110 },
  compactIcons: { flexDirection: 'row', gap: spacing.xxs },
  lifted: { transform: [{ translateY: -1 }] },
  liftedMore: {
    transform: [{ translateY: -2 }],
    boxShadow: '0px 2px 4px rgba(28, 28, 26, 0.08), 0px 10px 24px rgba(28, 28, 26, 0.10)',
  },
  pressed: { opacity: 0.85, transform: [{ scale: 0.985 }] },
  header: { flexDirection: 'row', gap: spacing.xs, alignItems: 'flex-start' },
  title: { flex: 1 },
  items: { gap: spacing.xs },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  itemIndented: { paddingLeft: spacing.lg },
  itemText: { flex: 1 },
  checked: { textDecorationLine: 'line-through' },
  empty: { fontStyle: 'italic' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  selected: { borderWidth: 2, margin: -1.5 },
  // La miniatura ocupa todo el ancho de la tarjeta, pegada arriba.
  thumbWrap: {
    marginTop: -spacing.md,
    marginHorizontal: -spacing.md,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    overflow: 'hidden',
  },
  thumb: { width: '100%' },
  thumbBadge: {
    position: 'absolute',
    right: spacing.sm,
    bottom: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  thumbBadgeText: { color: '#FFFFFF' },
  audio: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
});
