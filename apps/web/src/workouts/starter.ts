import type { Workout, WorkoutStep } from '@ohc/core';
import type { Messages } from '../i18n/index.tsx';

/** Workouts that ship with the app. They cannot be edited, only copied. */

const base = {
  version: 1,
  author: 'openHomeCycling',
  powerUnit: 'ftp',
} as const;

const RAMP_START_W = 100;
const RAMP_STEP_W = 20;
const RAMP_STEPS = 26; // 100 W to 600 W

const rampSteps = (begins: string): WorkoutStep[] =>
  Array.from({ length: RAMP_STEPS }, (_, i) => {
    const step: WorkoutStep = {
      type: 'steady',
      durationS: 60,
      power: RAMP_START_W + i * RAMP_STEP_W,
    };
    if (i === 0) {
      step.cues = [{ offsetS: 0, text: begins, durationS: 15 }];
    }
    return step;
  });

/** The starter workouts with their texts in one language. */
export const starterWorkouts = (t: Messages['starter']): readonly Workout[] => [
  {
    ...base,
    id: 'starter-ramp-test',
    name: t.rampTest.name,
    description: t.rampTest.description,
    tags: [t.tags.test],
    powerUnit: 'watts',
    test: 'ramp',
    steps: [
      {
        type: 'ramp',
        role: 'warmup',
        durationS: 300,
        from: 80,
        to: 120,
        cues: [{ offsetS: 0, text: t.rampTest.warmup }],
      },
      ...rampSteps(t.rampTest.begins),
    ],
  },
  {
    ...base,
    id: 'starter-endurance-hour',
    name: t.endurance.name,
    description: t.endurance.description,
    tags: [t.tags.endurance],
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 600, from: 0.45, to: 0.65 },
      { type: 'steady', durationS: 780, power: 0.68, cadenceRpm: 90 },
      {
        type: 'steady',
        durationS: 60,
        power: 0.68,
        cadenceRpm: 110,
        cues: [{ offsetS: 0, text: t.endurance.first }],
      },
      { type: 'steady', durationS: 780, power: 0.68, cadenceRpm: 90 },
      {
        type: 'steady',
        durationS: 60,
        power: 0.68,
        cadenceRpm: 110,
        cues: [{ offsetS: 0, text: t.endurance.second }],
      },
      { type: 'steady', durationS: 600, power: 0.7, cadenceRpm: 90 },
      {
        type: 'steady',
        durationS: 60,
        power: 0.68,
        cadenceRpm: 110,
        cues: [{ offsetS: 0, text: t.endurance.third }],
      },
      { type: 'ramp', role: 'cooldown', durationS: 600, from: 0.6, to: 0.4 },
    ],
  },
  {
    ...base,
    id: 'starter-sweet-spot-3x10',
    name: t.sweetSpot.name,
    description: t.sweetSpot.description,
    tags: [t.tags.sweetSpot],
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 600, from: 0.45, to: 0.7 },
      {
        type: 'intervals',
        repeat: 3,
        onDurationS: 600,
        offDurationS: 300,
        onPower: 0.9,
        offPower: 0.55,
        onCadenceRpm: 90,
        cues: [{ offsetS: 0, text: t.sweetSpot.settle }],
      },
      { type: 'ramp', role: 'cooldown', durationS: 420, from: 0.55, to: 0.4 },
    ],
  },
  {
    ...base,
    id: 'starter-vo2-5x3',
    name: t.vo2max.name,
    description: t.vo2max.description,
    tags: [t.tags.vo2max],
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 720, from: 0.45, to: 0.75 },
      { type: 'steady', durationS: 120, power: 0.6 },
      {
        type: 'intervals',
        repeat: 5,
        onDurationS: 180,
        offDurationS: 180,
        onPower: 1.15,
        offPower: 0.5,
        onCadenceRpm: 100,
        offCadenceRpm: 85,
        cues: [{ offsetS: 0, text: t.vo2max.cadence }],
      },
      { type: 'ramp', role: 'cooldown', durationS: 480, from: 0.55, to: 0.4 },
    ],
  },
  {
    ...base,
    id: 'starter-40-20',
    name: t.fortyTwenty.name,
    description: t.fortyTwenty.description,
    tags: [t.tags.vo2max],
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 600, from: 0.45, to: 0.75 },
      {
        type: 'intervals',
        repeat: 8,
        onDurationS: 40,
        offDurationS: 20,
        onPower: 1.2,
        offPower: 0.5,
        cues: [{ offsetS: 0, text: t.fortyTwenty.setOne }],
      },
      { type: 'steady', durationS: 300, power: 0.5 },
      {
        type: 'intervals',
        repeat: 8,
        onDurationS: 40,
        offDurationS: 20,
        onPower: 1.2,
        offPower: 0.5,
        cues: [{ offsetS: 0, text: t.fortyTwenty.setTwo }],
      },
      { type: 'ramp', role: 'cooldown', durationS: 480, from: 0.55, to: 0.4 },
    ],
  },
  {
    ...base,
    id: 'starter-sprints',
    name: t.sprints.name,
    description: t.sprints.description,
    tags: [t.tags.sprint],
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 600, from: 0.45, to: 0.75 },
      ...[1, 2, 3].flatMap((n): WorkoutStep[] => [
        {
          type: 'free',
          durationS: 15,
          maxEffort: true,
          cues: [{ offsetS: 0, text: t.sprints.sprint(n), durationS: 15 }],
        },
        { type: 'steady', durationS: 285, power: 0.5 },
      ]),
      { type: 'ramp', role: 'cooldown', durationS: 300, from: 0.55, to: 0.4 },
    ],
  },
  {
    ...base,
    id: 'starter-recovery',
    name: t.recovery.name,
    description: t.recovery.description,
    tags: [t.tags.recovery],
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 300, from: 0.4, to: 0.5 },
      { type: 'steady', durationS: 1200, power: 0.5, cadenceRpm: 90 },
      { type: 'ramp', role: 'cooldown', durationS: 300, from: 0.5, to: 0.4 },
    ],
  },
];
