import type { Workout, WorkoutStep } from '@ohc/core';

/** Workouts that ship with the app. They cannot be edited, only copied. */

const base = {
  version: 1,
  author: 'openHomeCycling',
  powerUnit: 'ftp',
} as const;

const RAMP_START_W = 100;
const RAMP_STEP_W = 20;
const RAMP_STEPS = 26; // 100 W to 600 W

const rampSteps: WorkoutStep[] = Array.from({ length: RAMP_STEPS }, (_, i) => {
  const step: WorkoutStep = {
    type: 'steady',
    durationS: 60,
    power: RAMP_START_W + i * RAMP_STEP_W,
  };
  if (i === 0) {
    step.cues = [{ offsetS: 0, text: 'The test starts. Each minute adds 20 W.', durationS: 15 }];
  }
  return step;
});

export const STARTER_WORKOUTS: readonly Workout[] = [
  {
    ...base,
    id: 'starter-ramp-test',
    name: 'FTP ramp test',
    description:
      'Estimates your FTP. After a warm-up, the target rises by 20 W every minute. Ride until you can no longer hold it, then press Finish. Your FTP is estimated as 75 % of your best minute.',
    tags: ['test'],
    powerUnit: 'watts',
    test: 'ramp',
    steps: [
      {
        type: 'ramp',
        role: 'warmup',
        durationS: 300,
        from: 80,
        to: 120,
        cues: [{ offsetS: 0, text: 'Warm up. The test starts in five minutes.' }],
      },
      ...rampSteps,
    ],
  },
  {
    ...base,
    id: 'starter-endurance-hour',
    name: 'Endurance hour',
    description: 'An hour of steady endurance riding with three short cadence drills.',
    tags: ['endurance'],
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 600, from: 0.45, to: 0.65 },
      { type: 'steady', durationS: 780, power: 0.68, cadenceRpm: 90 },
      {
        type: 'steady',
        durationS: 60,
        power: 0.68,
        cadenceRpm: 110,
        cues: [{ offsetS: 0, text: 'Spin up to 110 rpm for a minute.' }],
      },
      { type: 'steady', durationS: 780, power: 0.68, cadenceRpm: 90 },
      {
        type: 'steady',
        durationS: 60,
        power: 0.68,
        cadenceRpm: 110,
        cues: [{ offsetS: 0, text: 'Spin up again.' }],
      },
      { type: 'steady', durationS: 600, power: 0.7, cadenceRpm: 90 },
      {
        type: 'steady',
        durationS: 60,
        power: 0.68,
        cadenceRpm: 110,
        cues: [{ offsetS: 0, text: 'Last spin-up.' }],
      },
      { type: 'ramp', role: 'cooldown', durationS: 600, from: 0.6, to: 0.4 },
    ],
  },
  {
    ...base,
    id: 'starter-sweet-spot-3x10',
    name: 'Sweet spot 3 × 10',
    description: 'Three ten-minute blocks just below threshold, with five minutes easy between.',
    tags: ['sweet spot'],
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
        cues: [{ offsetS: 0, text: 'Settle in at a steady cadence. Breathe.' }],
      },
      { type: 'ramp', role: 'cooldown', durationS: 420, from: 0.55, to: 0.4 },
    ],
  },
  {
    ...base,
    id: 'starter-vo2-5x3',
    name: 'VO2 max 5 × 3',
    description: 'Five hard three-minute efforts with equal recovery.',
    tags: ['vo2 max'],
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
        cues: [{ offsetS: 0, text: 'Raise your cadence before each effort starts.' }],
      },
      { type: 'ramp', role: 'cooldown', durationS: 480, from: 0.55, to: 0.4 },
    ],
  },
  {
    ...base,
    id: 'starter-40-20',
    name: '40/20s',
    description: 'Two sets of eight 40-second efforts with 20 seconds of rest.',
    tags: ['vo2 max'],
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 600, from: 0.45, to: 0.75 },
      {
        type: 'intervals',
        repeat: 8,
        onDurationS: 40,
        offDurationS: 20,
        onPower: 1.2,
        offPower: 0.5,
        cues: [{ offsetS: 0, text: 'Set one of two.' }],
      },
      { type: 'steady', durationS: 300, power: 0.5 },
      {
        type: 'intervals',
        repeat: 8,
        onDurationS: 40,
        offDurationS: 20,
        onPower: 1.2,
        offPower: 0.5,
        cues: [{ offsetS: 0, text: 'Set two. Last one.' }],
      },
      { type: 'ramp', role: 'cooldown', durationS: 480, from: 0.55, to: 0.4 },
    ],
  },
  {
    ...base,
    id: 'starter-sprints',
    name: 'Road sprints',
    description:
      'Three all-out sprints with the trainer following the road, so you choose the gear and the effort.',
    tags: ['sprint'],
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 600, from: 0.45, to: 0.75 },
      ...[1, 2, 3].flatMap((n): WorkoutStep[] => [
        {
          type: 'free',
          durationS: 15,
          maxEffort: true,
          cues: [{ offsetS: 0, text: `Sprint ${n} of 3: all out!`, durationS: 15 }],
        },
        { type: 'steady', durationS: 285, power: 0.5 },
      ]),
      { type: 'ramp', role: 'cooldown', durationS: 300, from: 0.55, to: 0.4 },
    ],
  },
  {
    ...base,
    id: 'starter-recovery',
    name: 'Recovery spin',
    description: 'Thirty easy minutes to loosen the legs.',
    tags: ['recovery'],
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 300, from: 0.4, to: 0.5 },
      { type: 'steady', durationS: 1200, power: 0.5, cadenceRpm: 90 },
      { type: 'ramp', role: 'cooldown', durationS: 300, from: 0.5, to: 0.4 },
    ],
  },
];
