import { validateWorkout, workoutDurationS, workoutFocus } from '@ohc/core';
import { parseZwo, writeZwo } from '@ohc/formats';
import { describe, expect, test } from 'vitest';
import { de } from '../i18n/de.ts';
import { en } from '../i18n/en.ts';
import { fr } from '../i18n/fr.ts';
import { it } from '../i18n/it.ts';
import { starterWorkouts } from './starter.ts';

const STARTER_WORKOUTS = starterWorkouts(en.starter);

describe.each(STARTER_WORKOUTS.map((w) => [w.name, w] as const))('%s', (_, workout) => {
  test('is a valid workout', () => {
    expect(validateWorkout(workout)).toEqual(workout);
  });

  test('survives a ZWO round trip, apart from the test marker', () => {
    const plain = { ...workout };
    delete plain.test;
    expect(parseZwo(writeZwo(workout), { id: workout.id }).workout).toEqual(plain);
  });

  test('lasts between 10 minutes and 2 hours', () => {
    expect(workoutDurationS(workout)).toBeGreaterThanOrEqual(600);
    expect(workoutDurationS(workout)).toBeLessThanOrEqual(7200);
  });
});

test.each(Object.entries({ de, fr, it }))('are the same workouts in %s', (_, { starter }) => {
  const translated = starterWorkouts(starter);
  expect(translated.map((w) => w.id)).toEqual(STARTER_WORKOUTS.map((w) => w.id));
  for (const workout of translated) expect(validateWorkout(workout)).toEqual(workout);
});

test('ids are unique', () => {
  const ids = STARTER_WORKOUTS.map((w) => w.id);
  expect(new Set(ids).size).toBe(ids.length);
});

test('each starter workout has the focus its name promises', () => {
  const focus = Object.fromEntries(STARTER_WORKOUTS.map((w) => [w.name, workoutFocus(w, 250)]));
  expect(focus).toMatchInlineSnapshot(`
    {
      "40/20s": "vo2max",
      "Endurance hour": "endurance",
      "FTP ramp test": "test",
      "Recovery spin": "recovery",
      "Road sprints": "anaerobic",
      "Sweet spot 3 × 10": "sweet-spot",
      "VO2 max 5 × 3": "vo2max",
    }
  `);
});
