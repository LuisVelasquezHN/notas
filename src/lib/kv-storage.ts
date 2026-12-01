import type { StateStorage } from 'zustand/middleware';

import { kv, warmUpKv } from './kv';

/**
 * Adaptador del almacén clave-valor (`kv`) para zustand `persist`.
 * Requiere `warmUpKvStorage()` antes del primer uso (ver `AppBootstrap`).
 */
export const kvStorage: StateStorage = {
  getItem: (key) => kv.getItem(key),
  setItem: (key, value) => kv.setItem(key, value),
  removeItem: (key) => kv.removeItem(key),
};

export const warmUpKvStorage = warmUpKv;
