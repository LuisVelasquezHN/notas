import { and, asc, eq, inArray, like, sql } from 'drizzle-orm';
import { kv as keyValue } from '@/lib/kv';

import { getDb, type Database } from '@/db/client';
import { withTransaction } from '@/db/transaction';
import {
  noteTags,
  noteVersions,
  savedFilters,
  syncOutbox,
  syncState,
  tags,
  vaults,
} from '@/db/schema';
import { cleanupAfterDelete } from '@/features/attachments/repository';
import { disableBiometricUnlock } from '@/features/vault/biometrics';
import { lockVault } from '@/features/vault/store';
import { parseFilter, serializeFilter } from '@/features/filters/filter';

import { downloadAttachment, uploadAttachment } from './files';
import {
  planPull,
  rowIdOf,
  rowKey,
  toRemoteData,
  versionOf,
  type LocalSnapshot,
  type PullPlan,
  type RemoteChange,
  type Row,
} from './plan';
import { getSupabase } from './supabase';
import { enqueueAll } from './tracking';
import {
  SYNC_TABLES,
  SYNC_TABLE_KEYS,
  splitNoteTagId,
  tableKeyFromName,
  type SyncTableKey,
} from './tables';
import { useSyncStore } from './store';

/**
 * Sincronización con Supabase (PLAN.md §9). Cada pasada:
 * 1. baja lo que cambió en el servidor desde la última vez (`seq` > cursor) y lo aplica con
 *    `planPull` (gana lo más reciente; los cambios locales pendientes más nuevos se respetan);
 * 2. sube los cambios locales pendientes (`sync_outbox`) con `push_changes`, que solo sustituye
 *    lo que es igual o más reciente; antes, los ficheros de los adjuntos nuevos.
 * Las pasadas no se solapan: si se pide otra mientras corre una, se hace una más al terminar.
 */

const PAGE_SIZE = 1000;
const PUSH_BATCH = 200;
const ID_CHUNK = 500;

const kv = {
  /** La base de datos de esta cuenta ya se preparó (todo apuntado para subir, cursor a 0). */
  prepared: (userId: string) => `sync.prepared.${userId}`,
  cursor: (userId: string) => `sync.cursor.${userId}`,
  lastSync: (userId: string) => `sync.lastSyncedAt.${userId}`,
};

export function lastSyncedAt(userId: string): number | null {
  const value = keyValue.getItem(kv.lastSync(userId));
  return value ? Number(value) : null;
}

let running: Promise<void> | null = null;
let again = false;

/** Sincroniza ahora (si hay sesión). Los errores quedan en el estado (`useSyncStore`). */
export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await syncOnce();
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

async function syncOnce() {
  const { data } = await getSupabase().auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) return;
  const store = useSyncStore.getState();
  store.setStatus('syncing');
  try {
    await prepareAccount(userId);
    await pull(userId);
    await push(userId);
    const now = Date.now();
    keyValue.setItem(kv.lastSync(userId), String(now));
    useSyncStore.getState().setStatus('idle', now);
  } catch (e) {
    console.warn('Sync: error', e);
    useSyncStore.getState().setStatus('error');
  }
}

/** ¿Hay cambios locales sin subir? */
export async function hasPendingChanges(): Promise<boolean> {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)` })
    .from(syncOutbox);
  return Number(row?.count ?? 0) > 0;
}

/** Olvida el estado de sincronización de una cuenta eliminada. */
export function forgetAccount(userId: string) {
  keyValue.removeItem(kv.cursor(userId));
  keyValue.removeItem(kv.lastSync(userId));
  keyValue.removeItem(kv.prepared(userId));
}

/** Clave de la versión anterior (una sola base de datos): a quién pertenecían sus datos. */
export const LEGACY_OWNER_KEY = 'sync.userId';

/**
 * Quita del dispositivo todos los datos de la cuenta (al cerrar sesión): siguen en el servidor.
 * Así, si otra persona entra después con su cuenta en este dispositivo, no se le suben ni ve las
 * notas de la anterior. No se apunta nada para subir (no son borrados de verdad).
 */
export async function wipeLocalData(userId: string): Promise<void> {
  await clearLocalData();
  forgetAccount(userId);
}

/**
 * Vacía la base de datos abierta (y sus ficheros de adjuntos) sin apuntar nada para subir: no son
 * borrados de verdad, los datos se quitan del dispositivo (cerrar sesión) o se han movido a otra
 * base de datos (pasar las notas sin cuenta a una cuenta).
 */
export async function clearLocalData(): Promise<void> {
  // Notas seguras: se bloquean y se borran las claves guardadas para la biometría.
  lockVault();
  const vaultIds = await getDb().select({ id: vaults.id }).from(vaults);
  for (const { id } of vaultIds) await disableBiometricUnlock(id);
  await withTransaction(getDb(), async (tx) => {
    await setApplying(tx, true);
    await tx.delete(noteVersions).run();
    for (const key of [...SYNC_TABLE_KEYS].reverse()) await tx.delete(SYNC_TABLES[key].table).run();
    await tx.delete(syncOutbox).run();
    await setApplying(tx, false);
  });
  // Ficheros de los adjuntos; las notificaciones se cancelan solas (el scheduler ve el cambio).
  await cleanupAfterDelete();
}

/** Cuántas notas (normales y seguras) hay en la base de datos abierta. */
export async function localNoteCount(): Promise<number> {
  const db = getDb();
  const [a] = await db.select({ n: sql<number>`count(*)` }).from(SYNC_TABLES.notes.table);
  const [b] = await db.select({ n: sql<number>`count(*)` }).from(SYNC_TABLES.secureNotes.table);
  return Number(a?.n ?? 0) + Number(b?.n ?? 0);
}

/** Sincroniza solo si hay cambios locales sin subir (tras editar, al salir de la app). */
export async function syncIfPending(): Promise<void> {
  if (await hasPendingChanges()) await syncNow();
}

/**
 * Primera pasada con la base de datos de una cuenta (nueva o vaciada): lo que tenga se apunta para
 * subir (p. ej. notas pasadas desde el uso sin cuenta) y se baja la cuenta entera.
 */
async function prepareAccount(userId: string) {
  if (keyValue.getItem(kv.prepared(userId)) === '1') return;
  await enqueueAll(getDb());
  keyValue.setItem(kv.cursor(userId), '0');
  keyValue.setItem(kv.prepared(userId), '1');
}

// ---------------------------------------------------------------------------------------------
// Bajar

type RemoteRow = {
  tbl: string;
  row_id: string;
  updated_at: number;
  deleted: boolean;
  data: Record<string, unknown> | null;
  seq: number;
};

async function pull(userId: string) {
  let cursor = Number(keyValue.getItem(kv.cursor(userId)) ?? 0);
  const changes: RemoteChange[] = [];
  // Se baja todo antes de aplicar: una fila puede apuntar a otra que llega en una página posterior.
  for (;;) {
    const { data, error } = await getSupabase()
      .from('sync_rows')
      .select('tbl, row_id, updated_at, deleted, data, seq')
      .gt('seq', cursor)
      .order('seq', { ascending: true })
      .limit(PAGE_SIZE);
    if (error) throw error;
    const rows = data as RemoteRow[];
    for (const r of rows) {
      changes.push({
        tbl: r.tbl,
        rowId: r.row_id,
        updatedAt: Number(r.updated_at),
        deleted: r.deleted,
        data: r.data,
        seq: Number(r.seq),
      });
    }
    if (rows.length > 0) cursor = Number(rows[rows.length - 1].seq);
    if (rows.length < PAGE_SIZE) break;
  }
  if (changes.length === 0) return;

  const plan = planPull(changes, await loadSnapshot(changes));
  await downloadFiles(plan, userId);
  await applyPlan(plan);
  keyValue.setItem(kv.cursor(userId), String(cursor));
}

function chunks<T>(items: T[], size = ID_CHUNK): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

/** Filas locales con estos ids (en `note_tags`, ids `note|tag`). */
async function loadRows(key: SyncTableKey, rowIds: string[]): Promise<Row[]> {
  const db = getDb();
  const rows: Row[] = [];
  if (key === 'noteTags') {
    const wanted = new Set(rowIds);
    const noteIds = [...new Set(rowIds.map((id) => splitNoteTagId(id)?.noteId ?? ''))];
    for (const ids of chunks(noteIds)) {
      const pairs = await db.select().from(noteTags).where(inArray(noteTags.noteId, ids));
      rows.push(...pairs.filter((p) => wanted.has(rowIdOf('noteTags', p))));
    }
    return rows;
  }
  const table = SYNC_TABLES[key].table as typeof tags;
  for (const ids of chunks(rowIds)) {
    rows.push(...(await db.select().from(table).where(inArray(table.id, ids))));
  }
  return rows;
}

async function allIds(key: 'folders' | 'notes' | 'checklistItems' | 'tags') {
  const table = SYNC_TABLES[key].table as typeof tags;
  const rows = await getDb().select({ id: table.id }).from(table);
  return new Set(rows.map((r) => r.id));
}

async function loadSnapshot(changes: RemoteChange[]): Promise<LocalSnapshot> {
  const byTable = new Map<SyncTableKey, string[]>();
  for (const change of changes) {
    const key = tableKeyFromName(change.tbl);
    if (key) byTable.set(key, [...(byTable.get(key) ?? []), change.rowId]);
  }
  const rows = new Map<string, Row>();
  for (const [key, ids] of byTable) {
    for (const row of await loadRows(key, [...new Set(ids)])) {
      rows.set(rowKey(SYNC_TABLES[key].name, rowIdOf(key, row)), row);
    }
  }
  const pending = new Map(
    (await getDb().select().from(syncOutbox)).map((e) => [
      rowKey(e.tbl, e.rowId),
      { changedAt: e.changedAt, deleted: e.deleted },
    ]),
  );
  return {
    ids: {
      folders: await allIds('folders'),
      notes: await allIds('notes'),
      checklistItems: await allIds('checklistItems'),
      tags: await allIds('tags'),
    },
    rows,
    pending,
    tags: await getDb().select({ id: tags.id, name: tags.name }).from(tags),
  };
}

/**
 * Descarga los ficheros de los adjuntos nuevos. Los que no están en el servidor (o están en la
 * papelera y no se tenían aquí) no se aplican.
 */
async function downloadFiles(plan: PullPlan, userId: string) {
  const keep: PullPlan['upserts'] = [];
  for (const upsert of plan.upserts) {
    if (upsert.key === 'attachments' && upsert.row.localUri === '') {
      if (upsert.row.deletedAt != null) continue;
      const localUri = await downloadAttachment(userId, {
        id: String(upsert.row.id),
        mime: (upsert.row.mime as string | null) ?? null,
      });
      if (!localUri) continue;
      upsert.row = { ...upsert.row, localUri };
    }
    keep.push(upsert);
  }
  plan.upserts = keep;
}

async function setApplying(tx: Database, applying: boolean) {
  await tx.update(syncState).set({ applying }).where(eq(syncState.id, 1)).run();
}

/** Aplica el plan en una transacción. Solo se apunta para subir lo que el plan marca. */
async function applyPlan(plan: PullPlan) {
  await withTransaction(getDb(), async (tx) => {
    // 1. Etiquetas locales que se funden: se apartan de su nombre (único) para dejar sitio.
    for (const { from } of plan.tagMerges) {
      await tx
        .update(tags)
        .set({ name: sql`${tags.name} || ' · ' || ${tags.id}` })
        .where(eq(tags.id, from))
        .run();
    }

    await setApplying(tx, true);
    for (const { tbl, rowId } of plan.dropPending) {
      await tx
        .delete(syncOutbox)
        .where(and(eq(syncOutbox.tbl, tbl), eq(syncOutbox.rowId, rowId)))
        .run();
    }
    // 2. Borrados (primero lo que apunta a otras filas) y luego altas y cambios, en orden.
    for (const { key, rowId } of plan.deletes) {
      if (key === 'noteTags') {
        const pair = splitNoteTagId(rowId);
        if (pair) {
          await tx
            .delete(noteTags)
            .where(and(eq(noteTags.noteId, pair.noteId), eq(noteTags.tagId, pair.tagId)))
            .run();
        }
      } else {
        const table = SYNC_TABLES[key].table as typeof tags;
        await tx.delete(table).where(eq(table.id, rowId)).run();
      }
    }
    for (const { key, row, track } of plan.upserts) {
      if (track) await setApplying(tx, false);
      if (key === 'noteTags') {
        await tx
          .insert(noteTags)
          .values(row as never)
          .onConflictDoNothing()
          .run();
      } else {
        const table = SYNC_TABLES[key].table as typeof tags;
        await tx
          .insert(table)
          .values(row as never)
          .onConflictDoUpdate({ target: table.id, set: row as never })
          .run();
      }
      if (track) await setApplying(tx, true);
    }
    await setApplying(tx, false);

    // 3. Fusiones de etiquetas (se suben): las notas y carpetas inteligentes pasan a la que gana.
    for (const { from, to } of plan.tagMerges) {
      await tx.run(sql`INSERT OR IGNORE INTO note_tags (note_id, tag_id, created_at)
        SELECT note_id, ${to}, created_at FROM note_tags WHERE tag_id = ${from}`);
      const filters = await tx
        .select()
        .from(savedFilters)
        .where(like(savedFilters.queryJson, `%${from}%`))
        .all();
      for (const f of filters) {
        const filter = parseFilter(f.queryJson);
        if (!filter.tagIds?.includes(from)) continue;
        const tagIds = [...new Set(filter.tagIds.map((id) => (id === from ? to : id)))];
        await tx
          .update(savedFilters)
          .set({ queryJson: serializeFilter({ ...filter, tagIds }), updatedAt: Date.now() })
          .where(eq(savedFilters.id, f.id))
          .run();
      }
      await tx.delete(tags).where(eq(tags.id, from)).run();
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Subir

type PushChange = {
  tbl: string;
  row_id: string;
  updated_at: number;
  deleted: boolean;
  data: Row | null;
};

/** Errores de Postgres por una fila que no cumple los límites del servidor (no se reintentan). */
const REJECTED_CODES = new Set(['23514', 'P0001']);

/**
 * Sube un lote. Si el servidor rechaza alguna fila por sus límites (tamaño, número de filas o una
 * tabla que aún no admite), se suben una a una: las demás no se quedan atascadas. Devuelve las
 * rechazadas (`tbl:row_id`), que siguen pendientes y se reintentan en la próxima pasada (p. ej.
 * cuando se ejecute en Supabase el SQL que las admite).
 */
async function pushChanges(changes: PushChange[]): Promise<Set<string>> {
  const rejected = new Set<string>();
  const rpc = (batch: PushChange[]) => getSupabase().rpc('push_changes', { changes: batch });
  const { error } = await rpc(changes);
  if (!error) return rejected;
  if (!REJECTED_CODES.has(error.code)) throw error;
  for (const change of changes) {
    const single = await rpc([change]);
    if (!single.error) continue;
    if (!REJECTED_CODES.has(single.error.code)) throw single.error;
    console.warn('Sync: el servidor rechazó una fila', change.tbl, single.error.message);
    rejected.add(rowKey(change.tbl, change.row_id));
  }
  return rejected;
}

async function push(userId: string) {
  const db = getDb();
  /** Rechazadas en esta pasada: siguen en la cola, pero no se vuelven a enviar hasta la próxima. */
  const skipped = new Set<string>();
  for (;;) {
    const fetched = await db
      .select()
      .from(syncOutbox)
      .orderBy(asc(syncOutbox.changedAt))
      .limit(PUSH_BATCH + skipped.size);
    const entries = fetched
      .filter((e) => !skipped.has(rowKey(e.tbl, e.rowId)))
      .slice(0, PUSH_BATCH);
    if (entries.length === 0) return;

    const byTable = new Map<SyncTableKey, string[]>();
    for (const e of entries) {
      const key = tableKeyFromName(e.tbl);
      if (key && !e.deleted) byTable.set(key, [...(byTable.get(key) ?? []), e.rowId]);
    }
    const rows = new Map<string, Row>();
    for (const [key, ids] of byTable) {
      for (const row of await loadRows(key, ids)) {
        rows.set(rowKey(SYNC_TABLES[key].name, rowIdOf(key, row)), row);
      }
    }

    const changes: PushChange[] = [];
    for (const e of entries) {
      const key = tableKeyFromName(e.tbl);
      if (!key) continue;
      const row = e.deleted ? undefined : rows.get(rowKey(e.tbl, e.rowId));
      if (!row) {
        changes.push({
          tbl: e.tbl,
          row_id: e.rowId,
          updated_at: e.changedAt,
          deleted: true,
          data: null,
        });
        continue;
      }
      if (key === 'attachments' && row.deletedAt == null) {
        await uploadAttachment(userId, {
          id: String(row.id),
          localUri: String(row.localUri),
          mime: (row.mime as string | null) ?? null,
        });
      }
      changes.push({
        tbl: e.tbl,
        row_id: e.rowId,
        updated_at: versionOf(key, row),
        deleted: false,
        data: toRemoteData(key, row),
      });
    }

    const rejected = await pushChanges(changes);
    for (const key of rejected) skipped.add(key);

    // Solo se quita lo subido: si la fila cambió mientras tanto, `changed_at` ya es otro.
    await withTransaction(db, async (tx) => {
      for (const e of entries) {
        if (rejected.has(rowKey(e.tbl, e.rowId))) continue;
        await tx
          .delete(syncOutbox)
          .where(
            and(
              eq(syncOutbox.tbl, e.tbl),
              eq(syncOutbox.rowId, e.rowId),
              eq(syncOutbox.changedAt, e.changedAt),
            ),
          )
          .run();
      }
    });
    // Se repite hasta que no quede nada por enviar en esta pasada (lo subido sale de la cola).
  }
}
