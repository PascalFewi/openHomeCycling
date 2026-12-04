import { type Workout, WORKOUT_VERSION } from '@ohc/core';
import { parseZwo, writeZwo } from '@ohc/formats';
import type { Visibility } from '@ohc/server/api';
import { download, slug } from '../download.ts';
import type { Stores } from '../storage/stores.ts';
import type { Messages } from '../i18n/index.tsx';
import { starterWorkouts } from './starter.ts';

export interface WorkoutEntry {
  workout: Workout;
  /**
   * Starter workouts are built in and read-only. The rider's own can be edited and deleted.
   * Saved ones belong to someone else on the server and were saved with ❤.
   */
  source: 'starter' | 'mine' | 'saved';
  /** For the rider's own workouts on a server. */
  visibility?: Visibility;
  /** For saved workouts: who made it. */
  owner?: string;
}

/** The rider's workouts by name, then the ones they saved, then the starter set. */
export async function listWorkouts(stores: Stores, t: Messages): Promise<WorkoutEntry[]> {
  let mine: WorkoutEntry[] = [];
  let saved: WorkoutEntry[] = [];
  try {
    mine = (await stores.workouts.list())
      .sort((a, b) => a.workout.name.localeCompare(b.workout.name))
      .map(({ workout, visibility }) => ({
        workout,
        source: 'mine' as const,
        ...(visibility ? { visibility } : {}),
      }));
  } catch (error) {
    // No browser storage, or the server is away: only the starter set is available.
    console.warn(error);
  }
  try {
    saved = ((await stores.saved?.list()) ?? []).map(({ workout, owner }) => ({
      workout,
      source: 'saved' as const,
      owner,
    }));
  } catch (error) {
    console.warn(error);
  }
  return [
    ...mine,
    ...saved,
    ...starterWorkouts(t.starter).map((workout) => ({ workout, source: 'starter' as const })),
  ];
}

function newId(): string {
  return `workout-${crypto.randomUUID()}`;
}

export function blankWorkout(t: Messages): Workout {
  return {
    version: WORKOUT_VERSION,
    id: newId(),
    name: t.workouts.new,
    description: '',
    author: '',
    tags: [],
    powerUnit: 'ftp',
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 600, from: 0.45, to: 0.7 },
      { type: 'steady', durationS: 1200, power: 0.75 },
      { type: 'ramp', role: 'cooldown', durationS: 300, from: 0.6, to: 0.4 },
    ],
  };
}

/** An editable copy with a new id. Fitness-test status is not copied, since the steps may change. */
export function copyWorkout(workout: Workout, t: Messages): Workout {
  const copy: Workout = {
    ...structuredClone(workout),
    id: newId(),
    name: t.workouts.copyName(workout.name),
  };
  delete copy.test;
  return copy;
}

export async function importZwoFile(
  stores: Stores,
  file: File,
): Promise<{ workout: Workout; warnings: string[] }> {
  const result = parseZwo(await file.text(), { id: newId(), fileName: file.name });
  await stores.workouts.put(result.workout, 'private');
  return result;
}

export function downloadZwo(workout: Workout): void {
  download(writeZwo(workout), 'application/xml', `${slug(workout.name) || 'workout'}.zwo`);
}

/** Address of a workout to share with others signed in to the same server. */
export function workoutLink(id: string): string {
  return `${location.origin}${location.pathname}#/workout/${encodeURIComponent(id)}`;
}
