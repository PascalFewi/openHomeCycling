import { createCourse, DEFAULT_BIKE, summarizeRide } from '@ohc/core';
import { gradientRider, scriptedRider, SimulatedTrainer } from '@ohc/trainer';
import { describe, expect, test } from 'vitest';
import { parseScenario } from './scenario.ts';
import { simulateRide } from './simulate.ts';

const rider = { riderMassKg: 75, ...DEFAULT_BIKE };

// 10 km: flat, a 4 km climb at 7 %, a 3 km descent at 6 %, flat run-in.
const course = createCourse(
  [
    { distanceM: 0, elevationM: 450 },
    { distanceM: 2000, elevationM: 450 },
    { distanceM: 6000, elevationM: 730 },
    { distanceM: 9000, elevationM: 550 },
    { distanceM: 10_000, elevationM: 550 },
  ],
  'Synthetic pass',
);

describe('simulateRide', () => {
  test('a rider who responds to the gradient completes the course at believable speeds', () => {
    const trainer = new SimulatedTrainer({ rider: gradientRider({ flatPowerW: 200 }) });
    const ride = simulateRide({ course, rider, trainer, maxSeconds: 3600 });
    const summary = summarizeRide(ride);

    expect(ride.state.status).toBe('finished');
    expect(summary.distanceM).toBe(10_000);
    expect(summary.ascentM).toBeCloseTo(280, 3);

    const avgKmh = summary.avgSpeedMps * 3.6;
    expect(avgKmh).toBeGreaterThan(18);
    expect(avgKmh).toBeLessThan(30);

    const speedsKmh = (fromM: number, toM: number) =>
      ride.recording.samples
        .filter((s) => s.distanceM > fromM && s.distanceM < toM)
        .map((s) => s.speedMps * 3.6);
    const climb = speedsKmh(3000, 6000);
    const descent = speedsKmh(7000, 9000);
    expect(Math.max(...climb)).toBeLessThan(20);
    expect(Math.min(...climb)).toBeGreaterThan(9);
    expect(Math.min(...descent)).toBeGreaterThan(40);
    expect(Math.max(...descent)).toBeLessThan(80);
  });

  test('the trainer receives the grade of the road under the rider', () => {
    const trainer = new SimulatedTrainer({ rider: gradientRider({ flatPowerW: 200 }) });
    const seen = new Set<number>();
    trainer.onMeasurement(() => seen.add(Math.round(trainer.grade * 100)));
    simulateRide({ course, rider, trainer, maxSeconds: 3600 });
    expect([...seen]).toEqual([0, 7, -6]);
  });

  test('a script that ends early stops short of the finish', () => {
    const trainer = new SimulatedTrainer({
      rider: scriptedRider([{ durationS: 120, powerW: 200 }]),
    });
    const ride = simulateRide({ course, rider, trainer, maxSeconds: 600 });
    expect(ride.state.status).toBe('finished');
    expect(ride.state.distanceM).toBeGreaterThan(500);
    expect(ride.state.distanceM).toBeLessThan(2500);
    expect(ride.recording.events.map((e) => e.type)).toEqual(['start', 'pause', 'finish']);
  });

  test('two runs of the same scenario are identical', () => {
    const play = () => {
      const trainer = new SimulatedTrainer({ rider: gradientRider({ flatPowerW: 220 }) });
      const ride = simulateRide({ course, rider, trainer, maxSeconds: 3600 });
      return { state: ride.state, recording: ride.recording };
    };
    expect(play()).toEqual(play());
  });
});

describe('parseScenario', () => {
  const valid = {
    name: 'Example',
    rider: { riderMassKg: 70, cdA: 0.3 },
    course: [
      [0, 400],
      [1000, 430],
    ],
    power: [{ durationS: 60, powerW: 180, cadenceRpm: 85 }],
  };

  test('reads a valid scenario and applies bike defaults', () => {
    const scenario = parseScenario(valid);
    expect(scenario.name).toBe('Example');
    expect(scenario.rider).toEqual({ ...DEFAULT_BIKE, riderMassKg: 70, cdA: 0.3 });
    expect(scenario.course.lengthM).toBe(1000);
    expect(scenario.power).toEqual([{ durationS: 60, powerW: 180, cadenceRpm: 85 }]);
  });

  test.each([
    ['a non-object', 42, /JSON object/],
    ['a missing rider mass', { ...valid, rider: {} }, /riderMassKg/],
    ['a non-numeric rider field', { ...valid, rider: { riderMassKg: 70, crr: 'low' } }, /crr/],
    ['a malformed course point', { ...valid, course: [[0, 400], [1000]] }, /course\[1\]/],
    ['an invalid course', { ...valid, course: [[0, 400]] }, /at least two points/],
    ['an empty power list', { ...valid, power: [] }, /power/],
    ['a malformed power segment', { ...valid, power: [{ durationS: 60 }] }, /power\[0\]/],
  ])('rejects %s', (_label, input, message) => {
    expect(() => parseScenario(input)).toThrow(message);
  });
});
