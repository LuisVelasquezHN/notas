import Storage from 'expo-sqlite/kv-store';

/** Ya se copiaron aquí los valores del almacén anterior (expo-sqlite/kv-store). */
const MIGRATED_KEY = 'lv.kv-migrated';

const local = () => (typeof window === 'undefined' ? null : window.localStorage);

/**
 * En web, `localStorage`. Antes era expo-sqlite/kv-store, pero en Safari sus escrituras síncronas
 * se quedan bloqueadas (ver `db/client.ts`, `reserveSpace`) y `localStorage` ya es síncrono e
 * instantáneo. Mismo origen, misma protección que la base de datos.
 */
export const kv = {
  getItem: (key: string): string | null => local()?.getItem(key) ?? null,
  setItem: (key: string, value: string) => local()?.setItem(key, value),
  removeItem: (key: string) => local()?.removeItem(key),
};

/** La primera vez, copia lo que hubiera en el almacén anterior (ajustes, sesión, cursores…). */
export async function warmUpKv(): Promise<void> {
  const storage = local();
  if (!storage || storage.getItem(MIGRATED_KEY)) return;
  try {
    for (const key of await Storage.getAllKeysAsync()) {
      const value = await Storage.getItemAsync(key);
      if (value !== null && storage.getItem(key) === null) storage.setItem(key, value);
    }
  } catch (e) {
    console.warn('Preferencias: no se pudieron copiar las anteriores', e);
  }
  storage.setItem(MIGRATED_KEY, '1');
}
