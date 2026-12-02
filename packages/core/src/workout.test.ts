import { describe, expect, test } from 'vitest';
import {
  powerZone,
  segmentTarget,
  validateWorkout,
  type Workout,
  WorkoutError,
  workoutDurationS,
  workoutFocus,
  workoutSegments,
  workoutStats,
} from './workout.ts';

function workout(steps: Workout['steps'], extra: Partial<Workout> = {}): Workout {
  return {
    version: 1,
    id: 'w',
    name: 'Test',
    description: '',
    author: '',
    tags: [],
    powerUnit: 'ftp',
    steps,
    ...extra,
  };
}

const sample = workout([
  { type: 'ramp', role: 'warmup', durationS: 600, from: 0.4, to: 0.75 },
  {
    type: 'intervals',
    repeat: 3,
    onDurationS: 60,
    offDurationS: 30,
    onPower: 1.2,
    offPower: 0.5,
    onCadenceRpm: 100,
  },
  { type: 'steady', durationS: 300, power: 0.88, cues: [{ offsetS: 0, text: 'Settle in' }] },
  { type: 'free', durationS: 120, maxEffort: true },
  { type: 'ramp', role: 'cooldown', durationS: 300, from: 0.6, to: 0.3 },
]);

describe('timeline', () => {
  test('duration adds up every step and repetition', () => {
    expect(workoutDurationS(sample)).toBe(600 + 3 * 90 + 300 + 120 + 300);
  });

  test('intervals expand into on and off parts with start times', () => {
    const segments = workoutSegments(sample);
    expect(segments.map((s) => s.kind)).toEqual([
      'warmup',
      'on',
      'off',
      'on',
      'off',
      'on',
      'off',
      'steady',
      'maxEffort',
      'cooldown',
    ]);
    expect(segments[3]).toMatchObject({ stepIndex: 1, startS: 690, durationS: 60, repetition: 2 });
    expect(segments[1]!.cadenceRpm).toBe(100);
    expect(segments[2]!.cadenceRpm).toBeNull();
    expect(segments.at(-1)!.startS).toBe(workoutDurationS(sample) - 300);
  });

  test('intervals without rest leave out the empty off parts', () => {
    const segments = workoutSegments(
      workout([
        {
          type: 'intervals',
          repeat: 2,
          onDurationS: 60,
          offDurationS: 0,
          onPower: 1,
          offPower: 0.5,
        },
      ]),
    );
    expect(segments.map((s) => s.kind)).toEqual(['on', 'on']);
  });

  test('ramp targets interpolate; free steps have none', () => {
    const [warmup] = workoutSegments(sample);
    expect(segmentTarget(warmup!, 0)).toBeCloseTo(0.4);
    expect(segmentTarget(warmup!, 300)).toBeCloseTo(0.575);
    expect(segmentTarget(warmup!, 600)).toBeCloseTo(0.75);
    expect(segmentTarget(warmup!, 900)).toBeCloseTo(0.75);
    const free = workoutSegments(sample).find((s) => s.kind === 'maxEffort')!;
    expect(segmentTarget(free, 10)).toBeNull();
  });
});

describe('stats', () => {
  test('one hour at FTP is a load of 100', () => {
    const stats = workoutStats(workout([{ type: 'steady', durationS: 3600, power: 1 }]), 250);
    expect(stats.intensityFactor).toBeCloseTo(1, 6);
    expect(stats.load).toBeCloseTo(100, 6);
  });

  test('one hour at 75 % is about 56', () => {
    const stats = workoutStats(workout([{ type: 'steady', durationS: 3600, power: 0.75 }]), 250);
    expect(stats.load).toBeCloseTo(56.25, 6);
  });

  test('targets in watts are related to the given FTP', () => {
    const watts = workout([{ type: 'steady', durationS: 3600, power: 200 }], {
      powerUnit: 'watts',
    });
    expect(workoutStats(watts, 200).load).toBeCloseTo(100, 6);
    expect(workoutStats(watts, 400).load).toBeCloseTo(25, 6);
  });

  test('hard intervals weigh more than their average', () => {
    const intervals = workout([
      {
        type: 'intervals',
        repeat: 10,
        onDurationS: 120,
        offDurationS: 120,
        onPower: 1.2,
        offPower: 0.5,
      },
    ]);
    const stats = workoutStats(intervals, 250);
    expect(stats.intensityFactor).toBeGreaterThan(0.85);
    expect(stats.intensityFactor).toBeLessThan(1.2);
  });

  test('an empty workout has no load', () => {
    expect(workoutStats(workout([]), 250)).toEqual({ durationS: 0, intensityFactor: 0, load: 0 });
  });
});

describe('zones', () => {
  test.each([
    [0.5, 1],
    [0.6, 2],
    [0.85, 3],
    [1, 4],
    [1.1, 5],
    [1.5, 6],
  ])('%f of FTP is zone %i', (fraction, zone) => {
    expect(powerZone(fraction)).toBe(zone);
  });
});

describe('focus', () => {
  const warmup = { type: 'ramp', role: 'warmup', durationS: 600, from: 0.4, to: 0.7 } as const;
  const cooldown = { type: 'ramp', role: 'cooldown', durationS: 300, from: 0.6, to: 0.4 } as const;

  test('is the band of the main set, not of the warm-up and cool-down', () => {
    const sweetSpot = workout([
      warmup,
      {
        type: 'intervals',
        repeat: 3,
        onDurationS: 600,
        offDurationS: 300,
        onPower: 0.9,
        offPower: 0.5,
      },
      cooldown,
    ]);
    expect(workoutFocus(sweetSpot, 200)).toBe('sweet-spot');
  });

  test('short hard efforts outweigh long easy riding', () => {
    const sprints = workout([
      { type: 'steady', durationS: 3000, power: 0.65 },
      {
        type: 'intervals',
        repeat: 6,
        onDurationS: 15,
        offDurationS: 285,
        onPower: 2,
        offPower: 0.6,
      },
    ]);
    expect(workoutFocus(sprints, 200)).toBe('anaerobic');
    expect(workoutFocus(workout([{ type: 'steady', durationS: 3600, power: 0.65 }]), 200)).toBe(
      'endurance',
    );
  });

  test('converts watts with the given FTP', () => {
    const steady = workout([{ type: 'steady', durationS: 1200, power: 220 }], {
      powerUnit: 'watts',
    });
    expect(workoutFocus(steady, 220)).toBe('threshold');
    expect(workoutFocus(steady, 200)).toBe('vo2max');
  });

  test('counts all-out efforts as anaerobic and ignores free riding', () => {
    expect(
      workoutFocus(
        workout([
          { type: 'free', durationS: 1800 },
          { type: 'free', durationS: 30, maxEffort: true },
        ]),
        200,
      ),
    ).toBe('anaerobic');
    expect(workoutFocus(workout([{ type: 'free', durationS: 1800 }]), 200)).toBe('endurance');
  });

  test('uses the warm-up when there is nothing else, and marks fitness tests', () => {
    expect(workoutFocus(workout([warmup]), 200)).toBe('endurance');
    expect(workoutFocus(workout([warmup], { test: 'ramp' }), 200)).toBe('test');
  });
});

describe('validation', () => {
  test('accepts a valid workout and returns an equal copy', () => {
    const copy = validateWorkout(JSON.parse(JSON.stringify(sample)));
    expect(copy).toEqual(sample);
    expect(copy).not.toBe(sample);
  });

  test('drops unknown fields', () => {
    const input = { ...sample, extra: 1, steps: [{ ...sample.steps[2], extra: 2 }] };
    const copy = validateWorkout(input);
    expect(copy).not.toHaveProperty('extra');
    expect(copy.steps[0]).not.toHaveProperty('extra');
  });

  test.each([
    ['a missing version', { ...sample, version: undefined }, 'version'],
    ['an unknown unit', { ...sample, powerUnit: 'kcal' }, 'powerUnit'],
    [
      'an unknown step type',
      { ...sample, steps: [{ type: 'jump', durationS: 10 }] },
      'steps[0].type',
    ],
    [
      'a zero duration',
      { ...sample, steps: [{ type: 'steady', durationS: 0, power: 1 }] },
      'steps[0].durationS',
    ],
    [
      'a negative power',
      { ...sample, steps: [{ type: 'steady', durationS: 60, power: -1 }] },
      'steps[0].power',
    ],
    [
      'a power in watts given as FTP',
      { ...sample, steps: [{ type: 'steady', durationS: 60, power: 250 }] },
      'steps[0].power',
    ],
    [
      'a cadence of 5',
      { ...sample, steps: [{ type: 'steady', durationS: 60, power: 1, cadenceRpm: 5 }] },
      'cadenceRpm',
    ],
    ['a name that is not text', { ...sample, name: 3 }, 'name'],
    [
      'a role that is unknown',
      { ...sample, steps: [{ type: 'ramp', durationS: 60, from: 0.5, to: 1, role: 'sprint' }] },
      'role',
    ],
  ])('rejects %s', (_, input, path) => {
    expect(() => validateWorkout(input)).toThrow(WorkoutError);
    expect(() => validateWorkout(input)).toThrow(path);
  });

  test('accepts watts up to the limit in a watts workout', () => {
    const watts = {
      ...sample,
      powerUnit: 'watts',
      steps: [{ type: 'steady', durationS: 60, power: 250 }],
    };
    expect(validateWorkout(watts).steps[0]).toEqual({ type: 'steady', durationS: 60, power: 250 });
  });
});
