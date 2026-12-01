import type { ExpoSQLiteDatabase } from 'drizzle-orm/expo-sqlite';
import { migrate, useMigrations } from 'drizzle-orm/expo-sqlite/migrator';

import migrations from '../../drizzle/migrations';

import type { Database } from './client';

/**
 * El migrador de expo-sqlite solo usa el dialecto y la sesión de la base de datos: funciona
 * también con el driver asíncrono de web (ver `client.ts`), aunque su tipo pida el de expo.
 */
const asExpo = (db: Database) => db as unknown as ExpoSQLiteDatabase;

/** Aplica las migraciones pendientes. */
export function migrateDatabase(db: Database) {
  return migrate(asExpo(db), migrations);
}

/** Hook: aplica las migraciones pendientes al montar (ver `AppBootstrap`). */
export function useDatabaseMigrations(db: Database) {
  return useMigrations(asExpo(db), migrations);
}
