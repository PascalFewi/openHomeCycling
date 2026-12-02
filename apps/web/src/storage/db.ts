/**
 * The browser's IndexedDB, wrapped just enough for a few key-value stores:
 * - `elevations`: heights fetched from swisstopo, so a route is only fetched once.
 * - `routes`: routes the rider imported, so they survive a reload.
 * - `workouts`: workouts the rider built or imported.
 * - `rides`: finished rides, so they can be downloaded again later.
 */
import { validateWorkout, type Workout } from '@ohc/core';
import type { ElevationCache, RouteFile } from '@ohc/geo';
import type { FinishedRide } from '../ride/export.ts';

const DB_NAME = 'openHomeCycling';
const DB_VERSION = 2;
type StoreName = 'elevations' | 'routes' | 'workouts' | 'rides';

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('elevations')) db.createObjectStore('elevations');
      for (const store of ['routes', 'workouts', 'rides']) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'id' });
      }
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

/**
 * Where the rider's own workouts are kept. The server will implement the same interface in
 * milestone 5, so screens do not care where workouts live.
 */
export interface WorkoutRepository {
  list(): Promise<Workout[]>;
  put(workout: Workout): Promise<void>;
  delete(id: string): Promise<void>;
}

export const workoutStore: WorkoutRepository = {
  async list() {
    const stored = await run<unknown[]>('workouts', 'readonly', (s) => s.getAll());
    // A workout that no longer validates (for example after a format change) is skipped, not
    // allowed to break the list.
    return stored.flatMap((value) => {
      try {
        return [validateWorkout(value)];
      } catch {
        return [];
      }
    });
  },
  put: (workout) => run('workouts', 'readwrite', (s) => s.put(workout)).then(() => undefined),
  delete: (id) => run('workouts', 'readwrite', (s) => s.delete(id)).then(() => undefined),
};

export interface StoredRide extends FinishedRide {
  id: string;
}

export interface RideRepository {
  list(): Promise<StoredRide[]>;
  put(ride: StoredRide): Promise<void>;
  delete(id: string): Promise<void>;
}

export const rideStore: RideRepository = {
  async list() {
    const rides = await run<StoredRide[]>('rides', 'readonly', (s) => s.getAll());
    return rides.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  },
  put: (ride) => run('rides', 'readwrite', (s) => s.put(ride)).then(() => undefined),
  delete: (id) => run('rides', 'readwrite', (s) => s.delete(id)).then(() => undefined),
};
