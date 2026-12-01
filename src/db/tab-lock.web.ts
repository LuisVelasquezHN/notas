const LOCK_NAME = 'notas-database';

let acquired: Promise<void> | null = null;
let release: (() => void) | null = null;

/**
 * En web, SQLite guarda los datos en OPFS, que solo admite una conexión por fichero: una segunda
 * pestaña no podría abrir la base de datos ni el almacén de preferencias. Esta pestaña se queda
 * el candado (Web Locks) mientras esté abierta; si otra ya lo tiene, avisa con `onWaiting` y
 * continúa sola cuando la otra se cierra.
 *
 * Una sola vez por página: si se vuelve a pedir (p. ej. al volver a montarse la app), devuelve el
 * mismo candado en vez de esperar a sí misma ("la app está abierta en otra ventana").
 */
export function acquireDatabaseLock(onWaiting: () => void): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.locks) return Promise.resolve();
  acquired ??= new Promise((resolve) => {
    // El candado dura lo que la promesa que devuelve el callback: hasta salir de la página.
    const hold = () => {
      resolve();
      return new Promise<void>((done) => {
        release = done;
      });
    };
    void navigator.locks.request(LOCK_NAME, { ifAvailable: true }, (lock) => {
      if (lock) return hold();
      onWaiting();
      void navigator.locks.request(LOCK_NAME, hold);
      return undefined;
    });
  });
  return acquired;
}

/** Suelta el candado (al salir de la página, ver `web-sqlite.web.ts`). */
export function releaseDatabaseLock() {
  release?.();
  release = null;
  acquired = null;
}
