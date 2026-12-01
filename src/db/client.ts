import { drizzle } from 'drizzle-orm/expo-sqlite';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import { drizzle as drizzleProxy } from 'drizzle-orm/sqlite-proxy';
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';

import * as schema from './schema';
import { databaseName, rememberedScope, setActiveScope, type DataScope } from './scope';

/**
 * Base de datos de Drizzle, tipada como asíncrona en todas las plataformas: en iOS y Android el
 * driver de expo-sqlite es síncrono (un `await` no cambia nada), y en web es asíncrono (ver
 * `webDatabase`). `$client` es la conexión de expo-sqlite. Las transacciones, con
 * `withTransaction` (`db/transaction.ts`), no con `db.transaction`.
 */
export type Database = BaseSQLiteDatabase<'async', unknown, typeof schema> & {
  $client: SQLiteDatabase;
};

const OPEN_ATTEMPTS = 5;
const RETRY_DELAY_MS = 300;

let instance: Database | null = null;
let instanceScope: DataScope | null = null;
let opening: { scope: DataScope; promise: Promise<Database> } | null = null;

/**
 * Abre la base de datos del ámbito (cuenta o invitado, ver `scope.ts`); si había otra abierta, la
 * cierra antes. La apertura es asíncrona a propósito: en web, SQLite vive en un Web Worker y la
 * primera operación síncrona fallaría si el worker aún no ha cargado. Tras abrirla, el driver de
 * Drizzle (síncrono) funciona igual en todas las plataformas.
 */
export function openDatabase(scope: DataScope = rememberedScope()): Promise<Database> {
  if (opening?.scope === scope) return opening.promise;
  const previous = opening?.promise ?? Promise.resolve(null);
  const promise = (async () => {
    await previous.catch(() => null);
    if (instance && instanceScope === scope) return instance;
    if (instance) {
      const old = instance;
      instance = null;
      instanceScope = null;
      await old.$client.closeAsync().catch(() => undefined);
    }
    // `enableChangeListener` es necesario para que `useLiveQuery` reaccione a los cambios.
    const sqlite = await withRetry(() =>
      openDatabaseAsync(databaseName(scope), { enableChangeListener: true }),
    );
    await sqlite.execAsync('PRAGMA foreign_keys = ON;');
    if (Platform.OS !== 'web') {
      await sqlite.execAsync('PRAGMA journal_mode = WAL;');
    }
    instance =
      Platform.OS === 'web'
        ? webDatabase(sqlite)
        : (drizzle(sqlite, { schema }) as unknown as Database);
    instanceScope = scope;
    setActiveScope(scope);
    return instance;
  })();
  opening = { scope, promise };
  // Si falla, el siguiente intento vuelve a abrir (no se queda la promesa rechazada).
  promise.catch(() => {
    if (opening?.promise === promise) opening = null;
  });
  return promise;
}

/**
 * Web: Drizzle sobre la API asíncrona de expo-sqlite. El driver de expo-sqlite usa la síncrona, y en
 * Safari una escritura síncrona que necesita agrandar un fichero de OPFS se queda bloqueada para
 * siempre ("Sync operation timeout" y la pantalla en blanco): agrandarlo pasa por el hilo
 * principal, que está parado esperando a esa misma escritura. Las asíncronas no lo bloquean.
 */
function webDatabase(sqlite: SQLiteDatabase): Database {
  const db = drizzleProxy(
    async (query, params, method) => {
      if (method === 'run') {
        await sqlite.runAsync(query, params);
        return { rows: [] };
      }
      const statement = await sqlite.prepareAsync(query);
      try {
        const result = await statement.executeForRawResultAsync(params);
        const rows = await result.getAllAsync();
        return { rows: method === 'get' ? rows[0] : rows };
      } finally {
        await statement.finalizeAsync();
      }
    },
    { schema },
  );
  return Object.assign(db, { $client: sqlite }) as unknown as Database;
}

/**
 * En web, al cerrarse otra pestaña su candado (`tab-lock.web.ts`) puede liberarse un instante
 * antes que el fichero de OPFS: se reintenta la apertura unas cuantas veces.
 */
async function withRetry<T>(open: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await open();
    } catch (e) {
      if (Platform.OS !== 'web' || attempt >= OPEN_ATTEMPTS) throw e;
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    }
  }
}

/** Base de datos ya abierta. Solo se puede usar dentro de `<AppBootstrap>` (o tras `openDatabase()`). */
export function getDb(): Database {
  if (!instance) {
    throw new Error('La base de datos aún no está abierta: usa getDb() dentro de <AppBootstrap>.');
  }
  return instance;
}
