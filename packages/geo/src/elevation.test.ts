import { describe, expect, test } from 'vitest';
import { buildProfile, limitGrade, smoothByDistance, totalAscent } from './elevation.ts';

const range = (count: number, step: number) => Array.from({ length: count }, (_, i) => i * step);

describe('smoothByDistance', () => {
  test('leaves a straight ramp unchanged', () => {
    const d = range(50, 10);
    const ramp = d.map((x) => 400 + 0.06 * x);
    smoothByDistance(d, ramp, 60).forEach((value, i) => expect(value).toBeCloseTo(ramp[i]!, 9));
  });

  test('removes a one-sample spike', () => {
    const d = range(21, 10);
    const flat = d.map(() => 500);
    flat[10] = 512; // a 12 m spike, as from a wall next to the road
    const smoothed = smoothByDistance(d, flat, 60);
    expect(Math.max(...smoothed) - 500).toBeLessThan(2);
  });

  test('keeps the first and last values', () => {
    const d = range(10, 10);
    const values = d.map((x) => x * x);
    const smoothed = smoothByDistance(d, values, 60);
    expect(smoothed[0]).toBe(values[0]);
    expect(smoothed.at(-1)).toBe(values.at(-1));
  });

  test('a zero window changes nothing', () => {
    expect(smoothByDistance([0, 10, 20], [1, 5, 2], 0)).toEqual([1, 5, 2]);
  });

  test('rejects mismatched lengths', () => {
    expect(() => smoothByDistance([0, 10], [1], 60)).toThrow(RangeError);
  });
});

describe('limitGrade', () => {
  test('limits a step and carries the rest of the profile with it', () => {
    const limited = limitGrade([0, 10, 20, 30], [100, 100, 110, 110], 0.25);
    expect(limited).toEqual([100, 100, 102.5, 102.5]);
  });

  test('limits descents too', () => {
    expect(limitGrade([0, 10], [100, 90], 0.2)).toEqual([100, 98]);
  });
});

describe('buildProfile', () => {
  test('returns distance and elevation pairs with no grade above the limit', () => {
    const d = range(101, 10);
    const noisy = d.map((x, i) => 600 + 0.07 * x + (i % 2 === 0 ? 1.5 : -1.5));
    const profile = buildProfile(d, noisy, { smoothingWindowM: 60, maxGrade: 0.2 });
    expect(profile).toHaveLength(101);
    expect(profile[50]!.distanceM).toBe(500);
    for (let i = 1; i < profile.length; i++) {
      const grade = (profile[i]!.elevationM - profile[i - 1]!.elevationM) / 10;
      expect(Math.abs(grade)).toBeLessThanOrEqual(0.2 + 1e-12);
    }
    // Noise of ±1.5 m every 10 m adds over 100 m of fake climbing; smoothing removes it.
    expect(totalAscent(noisy)).toBeGreaterThan(180);
    expect(totalAscent(profile.map((p) => p.elevationM))).toBeCloseTo(70, -1);
  });
});

describe('totalAscent', () => {
  test('counts only rises', () => {
    expect(totalAscent([100, 110, 105, 120, 90])).toBe(25);
    expect(totalAscent([])).toBe(0);
  });
});
