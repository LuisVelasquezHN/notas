import { sql } from 'drizzle-orm';

import type { Database } from './client';

/** Transacciones en curso, una detrás de otra (SQLite no admite una dentro de otra). */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Ejecuta `fn` en una transacción: todo o nada. Sirve en las dos plataformas, con el driver
 * síncrono (iOS/Android) y con el asíncrono (web), a diferencia de `db.transaction`, que en el
 * síncrono no admite un callback asíncrono. Las transacciones se encadenan; no se puede llamar a
 * `withTransaction` dentro de otra (se esperaría a sí misma).
 */
export function withTransaction<T>(db: Database, fn: (tx: Database) => Promise<T>): Promise<T> {
  const run = async () => {
    await db.run(sql`BEGIN`);
    try {
      const result = await fn(db);
      await db.run(sql`COMMIT`);
      return result;
    } catch (e) {
      await Promise.resolve(db.run(sql`ROLLBACK`)).catch(() => undefined);
      throw e;
    }
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}
