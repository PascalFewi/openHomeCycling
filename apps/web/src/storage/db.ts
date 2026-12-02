/**
 * The browser's IndexedDB, wrapped just enough for two key-value stores:
 * - `elevations`: heights fetched from swisstopo, so a route is only fetched once.
 * - `routes`: routes the rider imported, so they survive a reload.
 */
import type { ElevationCache, RouteFile } from '@ohc/geo';

const DB_NAME = 'openHomeCycling';
const DB_VERSION = 1;
type StoreName = 'elevations' | 'routes';

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('elevations')) db.createObjectStore('elevations');
      if (!db.objectStoreNames.contains('routes'))
        db.createObjectStore('routes', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      opening = null;
      reject(request.error ?? new Error('Could not open browser storage'));
    };
  });
  return opening;
}

async function run<T>(
  store: StoreName,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const request = operation(db.transaction(store, mode).objectStore(store));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Browser storage failed'));
  });
}

/**
 * Elevation cache backed by IndexedDB. Storage failures are swallowed: without a cache the app
 * only fetches again, which is better than failing the route.
 */
export const elevationCache: ElevationCache = {
  async get(key) {
    try {
      return (
        (await run<number[] | undefined>('elevations', 'readonly', (s) => s.get(key))) ?? undefined
      );
    } catch {
      return undefined;
    }
  },
  async set(key, value) {
    try {
      await run('elevations', 'readwrite', (s) => s.put(value, key));
    } catch {
      // Ignore: see above.
    }
  },
};

export const routeStore = {
  list: () => run<RouteFile[]>('routes', 'readonly', (s) => s.getAll()),
  put: (route: RouteFile) => run('routes', 'readwrite', (s) => s.put(route)).then(() => undefined),
  delete: (id: string) => run('routes', 'readwrite', (s) => s.delete(id)).then(() => undefined),
};
