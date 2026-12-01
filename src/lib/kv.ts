import Storage from 'expo-sqlite/kv-store';

/**
 * Almacén clave-valor síncrono de la app (preferencias, cursores de sincronización…). En iOS y
 * Android, expo-sqlite/kv-store; en web, `localStorage` (ver `kv.web.ts`). Requiere `warmUpKv()`
 * antes del primer uso (ver `AppBootstrap`).
 */
export const kv = {
  getItem: (key: string): string | null => Storage.getItemSync(key),
  setItem: (key: string, value: string) => Storage.setItemSync(key, value),
  removeItem: (key: string) => {
    Storage.removeItemSync(key);
  },
};

/** Abre el almacén de forma asíncrona; después, la API síncrona es segura. */
export async function warmUpKv(): Promise<void> {
  await Storage.getLengthAsync();
}
