import { type Workout, WORKOUT_VERSION } from '@ohc/core';
import { parseZwo, writeZwo } from '@ohc/formats';
import { download, slug } from '../download.ts';
import { workoutStore } from '../storage/db.ts';
import { STARTER_WORKOUTS } from './starter.ts';

export interface WorkoutEntry {
  workout: Workout;
  /** Built-in workouts are read-only; the rider's own can be edited and deleted. */
  source: 'starter' | 'mine';
}

/** The rider's workouts first, newest name order, then the starter set. */
export async function listWorkouts(): Promise<WorkoutEntry[]> {
  let mine: Workout[] = [];
  try {
    mine = await workoutStore.list();
  } catch {
    // No browser storage: only the starter set is available.
  }
  return [
    ...mine
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((workout) => ({ workout, source: 'mine' as const })),
    ...STARTER_WORKOUTS.map((workout) => ({ workout, source: 'starter' as const })),
  ];
}

function newId(): string {
  return `workout-${crypto.randomUUID()}`;
}

export function blankWorkout(): Workout {
  return {
    version: WORKOUT_VERSION,
    id: newId(),
    name: 'New workout',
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
export function copyWorkout(workout: Workout): Workout {
  const copy: Workout = {
    ...structuredClone(workout),
    id: newId(),
    name: `${workout.name} (copy)`,
  };
  delete copy.test;
  return copy;
}

export async function importZwoFile(file: File): Promise<{ workout: Workout; warnings: string[] }> {
  const result = parseZwo(await file.text(), { id: newId(), fileName: file.name });
  await workoutStore.put(result.workout);
  return result;
}

export function downloadZwo(workout: Workout): void {
  download(writeZwo(workout), 'application/xml', `${slug(workout.name) || 'workout'}.zwo`);
}
