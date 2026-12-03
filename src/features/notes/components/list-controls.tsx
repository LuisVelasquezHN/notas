import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { IconButton } from '@/components/ui';

import { SortSheet } from './sort-sheet';
import { ViewOptionsSheet } from './view-options-sheet';

/** Botones de cabecera para ordenar y elegir la vista (diseño, estilo de tarjeta…). */
export function ListControls({ sortable = true }: { sortable?: boolean }) {
  const [sortOpen, setSortOpen] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const { t } = useTranslation();

  return (
    <>
      {sortable ? (
        <IconButton
          icon="sort"
          accessibilityLabel={t('sort.button')}
          onPress={() => setSortOpen(true)}
        />
      ) : null}
      <IconButton
        icon="tune"
        accessibilityLabel={t('view.title')}
        testID="view-options"
        onPress={() => setViewOpen(true)}
      />
      <SortSheet visible={sortOpen} onClose={() => setSortOpen(false)} />
      <ViewOptionsSheet visible={viewOpen} onClose={() => setViewOpen(false)} />
    </>
  );
}
