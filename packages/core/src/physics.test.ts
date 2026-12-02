import { describe, expect, test } from 'vitest';
import {
  createPhysicsParams,
  DEFAULT_BIKE,
  type PhysicsParams,
  resistingForce,
  steadyStateSpeed,
  stepSpeed,
} from './physics.ts';

const rider = { riderMassKg: 75, ...DEFAULT_BIKE };
const params = createPhysicsParams(rider);
const DT = 0.1;
const KMH = 3.6;

/** Hold power and grade constant and return the speed after the given time. */
function settle(p: PhysicsParams, powerW: number, grade: number, seconds = 600, from = 0): number {
  let v = from;
  for (let i = 0; i < seconds / DT; i++) v = stepSpeed(p, v, powerW, grade, DT);
  return v;
}

describe('steady state', () => {
  test('250 W on the flat is a realistic road speed', () => {
    const kmh = settle(params, 250, 0) * KMH;
    expect(kmh).toBeGreaterThan(34);
    expect(kmh).toBeLessThan(39);
  });

  test('250 W on an 8 % climb is a realistic climbing speed', () => {
    const kmh = settle(params, 250, 0.08) * KMH;
    expect(kmh).toBeGreaterThan(11);
    expect(kmh).toBeLessThan(14);
  });

  test.each([
    [100, 0],
    [250, 0],
    [400, 0],
    [250, 0.05],
    [250, 0.12],
    [150, -0.03],
    [0, -0.06],
  ])('stepping converges on the power balance at %d W, grade %d', (powerW, grade) => {
    const stepped = settle(params, powerW, grade);
    const solved = steadyStateSpeed(params, powerW, grade);
    expect(stepped).toBeCloseTo(solved, 2);
    // The solved speed satisfies the balance: wheel power equals resisting force times speed.
    const wheelPower = powerW * params.drivetrainEfficiency;
    expect(resistingForce(params, solved, grade) * solved).toBeCloseTo(wheelPower, 3);
  });

  test('a heavier rider climbs more slowly at the same power', () => {
    const heavy = createPhysicsParams({ ...rider, riderMassKg: 95 });
    expect(steadyStateSpeed(heavy, 250, 0.08)).toBeLessThan(steadyStateSpeed(params, 250, 0.08));
  });

  test('no power on flat or uphill means standing still', () => {
    expect(steadyStateSpeed(params, 0, 0)).toBe(0);
    expect(steadyStateSpeed(params, 0, 0.05)).toBe(0);
  });
});

describe('transients', () => {
  test('starts from rest under power', () => {
    expect(stepSpeed(params, 0, 200, 0, DT)).toBeGreaterThan(0);
  });

  test('with only pedal power acting, kinetic energy equals the work delivered', () => {
    const frictionless = createPhysicsParams({ ...rider, cdA: 0, crr: 0 }, { maxSpeedMps: 1000 });
    const seconds = 20;
    const v = settle(frictionless, 300, 0, seconds);
    const kinetic = 0.5 * frictionless.totalMassKg * v * v;
    expect(kinetic).toBeCloseTo(300 * frictionless.drivetrainEfficiency * seconds, 6);
  });

  test('coasts to a stop on the flat and never goes negative', () => {
    let v = 10;
    for (let i = 0; i < 6000; i++) {
      v = stepSpeed(params, v, 0, 0, DT);
      expect(v).toBeGreaterThanOrEqual(0);
    }
    expect(v).toBe(0);
  });

  test('does not roll backwards on a climb without power', () => {
    expect(stepSpeed(params, 0, 0, 0.1, DT)).toBe(0);
    expect(settle(params, 0, 0.1, 60, 5)).toBe(0);
  });

  test('rolls away from rest on a descent without power', () => {
    expect(stepSpeed(params, 0, 0, -0.05, DT)).toBeGreaterThan(0);
  });

  test('stays put on a descent too shallow to overcome rolling resistance', () => {
    expect(stepSpeed(params, 0, 0, -0.002, DT)).toBe(0);
  });

  test('speed is capped on very steep descents', () => {
    expect(settle(params, 0, -0.25)).toBe(params.maxSpeedMps);
  });

  test('negative or missing power is treated as zero', () => {
    expect(stepSpeed(params, 5, -100, 0, DT)).toBe(stepSpeed(params, 5, 0, 0, DT));
  });
});

describe('parameter validation', () => {
  test.each([
    { riderMassKg: 0 },
    { riderMassKg: Number.NaN },
    { bikeMassKg: -1 },
    { cdA: -0.1 },
    { drivetrainEfficiency: 0 },
    { drivetrainEfficiency: 1.2 },
  ])('rejects %o', (override) => {
    expect(() => createPhysicsParams({ ...rider, ...override })).toThrow(RangeError);
  });
});
