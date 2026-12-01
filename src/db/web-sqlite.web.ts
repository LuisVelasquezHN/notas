import { releaseDatabaseLock } from './tab-lock';

/** Tiempo máximo de una operación síncrona de SQLite antes de darla por fallida. */
const SYNC_TIMEOUT_MS = 10_000;
/** expo-sqlite da por fallida una operación síncrona tras este número de `Atomics.pause()`. */
const PAUSES_BEFORE_TIMEOUT = 1_000_000;

let installed = false;

/**
 * Arreglos de expo-sqlite en web. Se instalan al cargar la app, antes de abrir la base de datos
 * (que es cuando se crea el worker de SQLite).
 */
export function installWebSqliteFixes() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  slowDownAtomicsPause();
  releaseOnPageHide();
}

/**
 * Las operaciones síncronas (las que usa Drizzle) esperan al worker contando hasta un millón de
 * `Atomics.pause()`, unos 40 ms en Chrome y Safari. En Safari OPFS guarda en disco de verdad en
 * cada escritura, y crear una nota (con sus disparadores) puede pasar de 40 ms: "Sync operation
 * timeout" y la pantalla en blanco. Cada pausa pasa a durar lo justo para que el límite sea
 * `SYNC_TIMEOUT_MS`, calibrado en este dispositivo.
 */
function slowDownAtomicsPause() {
  if (typeof Atomics.pause !== 'function' || typeof SharedArrayBuffer === 'undefined') return;
  const cell = new Int32Array(new SharedArrayBuffer(4));
  // `Atomics.load` no se puede eliminar al optimizar, a diferencia de un bucle vacío.
  const spin = (loads: number) => {
    for (let i = 0; i < loads; i++) Atomics.load(cell, 0);
  };
  const sample = 2_000_000;
  const start = performance.now();
  spin(sample);
  const msPerLoad = Math.max((performance.now() - start) / sample, 1e-7);
  const loadsPerPause = Math.max(
    1,
    Math.round(SYNC_TIMEOUT_MS / PAUSES_BEFORE_TIMEOUT / msPerLoad),
  );
  Atomics.pause = () => spin(loadsPerPause);
}

/**
 * Workers de la página. El de SQLite (expo-sqlite) tiene abiertos todos los ficheros de OPFS
 * mientras viva, aunque se cierre la base de datos: solo se liberan al terminarlo. La librería no
 * lo expone, así que se anotan al crearse.
 */
const workers: Worker[] = [];

/**
 * Al salir de la página en la misma pestaña (recargar, ir a Google a iniciar sesión y volver…),
 * el navegador puede mantener la página anterior viva un momento, o guardarla congelada para el
 * botón "atrás", con los ficheros y el candado aún suyos: la página nueva no podía abrir la base
 * de datos ("No se pudo abrir la base de datos" en Safari, o "la app está abierta en otra
 * ventana" tras iniciar sesión). Por eso al salir se termina SQLite y se suelta el candado, y si
 * el navegador devuelve la página congelada, se recarga.
 */
function releaseOnPageHide() {
  if (typeof window.Worker === 'undefined') return;
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      workers.push(this);
    }
  };
  window.addEventListener('pagehide', () => {
    for (const worker of workers.splice(0)) worker.terminate();
    releaseDatabaseLock();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) window.location.reload();
  });
}
