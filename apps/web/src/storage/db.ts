/**
 * The browser's IndexedDB, wrapped just enough for a few key-value stores:
 * - `elevations`: heights fetched from swisstopo, so a route is only fetched once.
 * - `routes`: routes the rider imported, so they survive a reload.
 * - `workouts`: workouts the rider built or imported.
 * - `rides`: finished rides, so they can be downloaded again later.
 */
import { validateWorkout, type Workout } from '@ohc/core';
import type { ElevationCache, RouteFile } from '@ohc/geo';
import type { RideItem, RideRepository, StoredRide, WorkoutRepository } from './stores.ts';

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

async function allWorkouts(): Promise<Workout[]> {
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
}

/** Workouts kept in this browser. They have no visibility: nobody else can see them. */
export const browserWorkouts: WorkoutRepository = {
  list: async () => (await allWorkouts()).map((workout) => ({ workout, visibility: null })),
  put: (workout) => run('workouts', 'readwrite', (s) => s.put(workout)).then(() => undefined),
  delete: (id) => run('workouts', 'readwrite', (s) => s.delete(id)).then(() => undefined),
};

export function rideItem(ride: StoredRide): RideItem {
  const item: RideItem = {
    id: ride.id,
    routeName: ride.routeName,
    startedAt: ride.startedAt,
    summary: ride.summary,
    hasTrack: ride.track !== null,
  };
  if (ride.test) item.test = ride.test;
  return item;
}

async function allRides(): Promise<StoredRide[]> {
  const rides = await run<StoredRide[]>('rides', 'readonly', (s) => s.getAll());
  return rides.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
}

/** Rides kept in this browser. */
export const browserRides: RideRepository = {
  list: async () => (await allRides()).map(rideItem),
  async get(id) {
    const ride = await run<StoredRide | undefined>('rides', 'readonly', (s) => s.get(id));
    if (!ride) throw new Error('This ride is no longer in this browser.');
    return ride;
  },
  put: (ride) => run('rides', 'readwrite', (s) => s.put(ride)).then(() => undefined),
  delete: (id) => run('rides', 'readwrite', (s) => s.delete(id)).then(() => undefined),
};

/** Everything in this browser, for copying it to an account. */
export const browserData = { workouts: allWorkouts, rides: allRides };
