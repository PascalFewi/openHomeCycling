/**
 * Where the rider's workouts and rides live. Signed out, that is this browser; signed in to a
 * server, it is the server. Screens use the same interfaces either way and get the current
 * stores from `useStores()`.
 */
import type { Workout } from '@ohc/core';
import type {
  PutWorkout,
  RideListItem,
  Visibility,
  WorkoutEntry as ServerEntry,
} from '@ohc/server/api';
import { createContext, useContext } from 'react';
import { api } from '../api/client.ts';
import type { FinishedRide } from '../ride/export.ts';
import { browserRides, browserWorkouts } from './db.ts';

export interface StoredRide extends FinishedRide {
  id: string;
}

/** One of the rider's own workouts. Visibility is null in the browser, where nobody else looks. */
export interface MyWorkout {
  workout: Workout;
  visibility: Visibility | null;
}

export interface WorkoutRepository {
  list(): Promise<MyWorkout[]>;
  /** Store a workout; the visibility is kept as it was if not given. */
  put(workout: Workout, visibility?: Visibility): Promise<void>;
  delete(id: string): Promise<void>;
}

/** What the ride list shows. */
export interface RideItem extends Omit<RideListItem, 'startedAt'> {
  startedAt: Date;
}

export interface RideRepository {
  list(): Promise<RideItem[]>;
  get(id: string): Promise<StoredRide>;
  put(ride: StoredRide): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Workouts by others that the rider saved with ❤. Only on a server. */
export interface SavedRepository {
  list(): Promise<ServerEntry[]>;
  save(id: string): Promise<void>;
  unsave(id: string): Promise<void>;
}

export interface Stores {
  kind: 'browser' | 'server';
  workouts: WorkoutRepository;
  rides: RideRepository;
  saved: SavedRepository | null;
}

export const browserStores: Stores = {
  kind: 'browser',
  workouts: browserWorkouts,
  rides: browserRides,
  saved: null,
};

const path = (id: string) => encodeURIComponent(id);

function serverWorkouts(): WorkoutRepository {
  // The last visibility seen per workout, so an edit keeps it unless the rider changes it.
  const known = new Map<string, Visibility>();
  return {
    async list() {
      const { workouts } = await api<{ workouts: ServerEntry[] }>('GET', '/workouts');
      for (const entry of workouts) known.set(entry.workout.id, entry.visibility);
      return workouts.map(({ workout, visibility }) => ({ workout, visibility }));
    },
    async put(workout, visibility) {
      const body: PutWorkout = {
        workout,
        visibility: visibility ?? known.get(workout.id) ?? 'private',
      };
      const entry = await api<ServerEntry>('PUT', `/workouts/${path(workout.id)}`, body);
      known.set(workout.id, entry.visibility);
    },
    delete: (id) => api('DELETE', `/workouts/${path(id)}`),
  };
}

const serverRides: RideRepository = {
  async list() {
    const { rides } = await api<{ rides: RideListItem[] }>('GET', '/rides');
    return rides.map((ride) => ({ ...ride, startedAt: new Date(ride.startedAt) }));
  },
  async get(id) {
    const ride = await api<Omit<FinishedRide, 'startedAt'> & { startedAt: string }>(
      'GET',
      `/rides/${path(id)}`,
    );
    return { ...ride, id, startedAt: new Date(ride.startedAt) };
  },
  async put({ id, ...ride }) {
    await api('PUT', `/rides/${path(id)}`, ride);
  },
  delete: (id) => api('DELETE', `/rides/${path(id)}`),
};

const serverSaved: SavedRepository = {
  list: async () => (await api<{ workouts: ServerEntry[] }>('GET', '/workouts/saved')).workouts,
  save: (id) => api('PUT', `/workouts/${path(id)}/save`),
  unsave: (id) => api('DELETE', `/workouts/${path(id)}/save`),
};

export function createServerStores(): Stores {
  return { kind: 'server', workouts: serverWorkouts(), rides: serverRides, saved: serverSaved };
}

export const StoresContext = createContext<Stores>(browserStores);

export function useStores(): Stores {
  return useContext(StoresContext);
}
