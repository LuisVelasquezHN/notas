import { useMemo, type ReactElement, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import type { Note } from '@/db/schema';

type ColumnNoteListProps = {
  notes: Note[];
  columns: number;
  /** Alto aproximado de cada tarjeta, para repartirlas entre columnas. */
  estimateHeight: (note: Note) => number;
  renderCard: (note: Note) => ReactNode;
  ListHeaderComponent?: ReactElement | null;
  contentStyle?: StyleProp<ViewStyle>;
};

/**
 * Lista de notas en columnas (cuadrícula tipo masonry o, con una columna, lista) sin
 * virtualizar: el navegador coloca las tarjetas. Se usa en web: con FlashList, al volver a una
 * pantalla que estuvo oculta, las tarjetas aparecían todas amontonadas en el mismo sitio hasta
 * volver a medirse.
 *
 * Cada nota va a la columna más corta (por su alto estimado): el orden se lee por filas, de
 * izquierda a derecha, como en la cuadrícula de siempre.
 */
export function ColumnNoteList({
  notes,
  columns,
  estimateHeight,
  renderCard,
  ListHeaderComponent,
  contentStyle,
}: ColumnNoteListProps) {
  const split = useMemo(() => {
    const cols: Note[][] = Array.from({ length: columns }, () => []);
    const heights = new Array<number>(columns).fill(0);
    for (const note of notes) {
      const shortest = heights.indexOf(Math.min(...heights));
      cols[shortest].push(note);
      heights[shortest] += estimateHeight(note);
    }
    return cols;
  }, [notes, columns, estimateHeight]);

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={contentStyle}>
      {ListHeaderComponent ? <View style={styles.header}>{ListHeaderComponent}</View> : null}
      <View style={styles.row}>
        {split.map((column, i) => (
          <View key={i} style={styles.column}>
            {column.map((note) => (
              <View key={note.id} style={styles.cell}>
                {renderCard(note)}
              </View>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 4 },
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  column: { flex: 1, minWidth: 0 },
  cell: { padding: 4 },
});
