import { describe, expect, test } from 'vitest';
import { ascentBetween, createCourse, elevationAt, gradeAt, sampleProfile } from './course.ts';

// Flat for 1 km, 5 % climb for 2 km, 10 % descent for 1 km.
const course = createCourse(
  [
    { distanceM: 0, elevationM: 500 },
    { distanceM: 1000, elevationM: 500 },
    { distanceM: 3000, elevationM: 600 },
    { distanceM: 4000, elevationM: 500 },
  ],
  'Test hill',
);

describe('createCourse', () => {
  test('reports length and name', () => {
    expect(course.lengthM).toBe(4000);
    expect(course.name).toBe('Test hill');
  });

  test('does not alias the caller’s array', () => {
    const points = [
      { distanceM: 0, elevationM: 0 },
      { distanceM: 100, elevationM: 1 },
    ];
    const c = createCourse(points);
    points[1]!.elevationM = 99;
    expect(elevationAt(c, 100)).toBe(1);
  });

  test.each([
    ['fewer than two points', [{ distanceM: 0, elevationM: 0 }]],
    [
      'not starting at zero',
      [
        { distanceM: 5, elevationM: 0 },
        { distanceM: 10, elevationM: 0 },
      ],
    ],
    [
      'distance going backwards',
      [
        { distanceM: 0, elevationM: 0 },
        { distanceM: 10, elevationM: 0 },
        { distanceM: 5, elevationM: 0 },
      ],
    ],
    [
      'repeated distance',
      [
        { distanceM: 0, elevationM: 0 },
        { distanceM: 10, elevationM: 0 },
        { distanceM: 10, elevationM: 3 },
      ],
    ],
    [
      'non-finite elevation',
      [
        { distanceM: 0, elevationM: Number.NaN },
        { distanceM: 10, elevationM: 0 },
      ],
    ],
  ])('rejects %s', (_label, points) => {
    expect(() => createCourse(points)).toThrow(RangeError);
  });
});

describe('elevationAt', () => {
  test('interpolates within a segment', () => {
    expect(elevationAt(course, 500)).toBe(500);
    expect(elevationAt(course, 2000)).toBe(550);
    expect(elevationAt(course, 3500)).toBe(550);
  });

  test('is exact at vertices', () => {
    expect(elevationAt(course, 0)).toBe(500);
    expect(elevationAt(course, 3000)).toBe(600);
    expect(elevationAt(course, 4000)).toBe(500);
  });

  test('clamps outside the course', () => {
    expect(elevationAt(course, -50)).toBe(500);
    expect(elevationAt(course, 9999)).toBe(500);
  });
});

describe('gradeAt', () => {
  test('returns the grade of the containing segment', () => {
    expect(gradeAt(course, 500)).toBe(0);
    expect(gradeAt(course, 2000)).toBeCloseTo(0.05);
    expect(gradeAt(course, 3500)).toBeCloseTo(-0.1);
  });

  test('uses the segment ahead at a vertex', () => {
    expect(gradeAt(course, 1000)).toBeCloseTo(0.05);
    expect(gradeAt(course, 3000)).toBeCloseTo(-0.1);
  });

  test('uses the first and last segment outside the course', () => {
    expect(gradeAt(course, -10)).toBe(0);
    expect(gradeAt(course, 4000)).toBeCloseTo(-0.1);
    expect(gradeAt(course, 5000)).toBeCloseTo(-0.1);
  });
});

describe('ascentBetween', () => {
  test('counts only the uphill part', () => {
    expect(ascentBetween(course, 0, 4000)).toBeCloseTo(100, 9);
    expect(ascentBetween(course, 0, 1000)).toBe(0);
    expect(ascentBetween(course, 3000, 4000)).toBe(0);
  });

  test('counts a summit crossed between the two distances in full', () => {
    expect(ascentBetween(course, 2990, 3010)).toBeCloseTo(0.5, 9);
  });

  test('handles partial segments, empty ranges and ranges outside the course', () => {
    expect(ascentBetween(course, 1500, 2500)).toBeCloseTo(50, 9);
    expect(ascentBetween(course, 2000, 2000)).toBe(0);
    expect(ascentBetween(course, 2500, 2000)).toBe(0);
    expect(ascentBetween(course, -500, 99_999)).toBeCloseTo(100, 9);
  });
});

describe('sampleProfile', () => {
  test('returns evenly spaced points including the end', () => {
    const samples = sampleProfile(course, 1000, 3000, 500);
    expect(samples.map((s) => s.distanceM)).toEqual([1000, 1500, 2000, 2500, 3000]);
    expect(samples.map((s) => s.elevationM)).toEqual([500, 525, 550, 575, 600]);
  });

  test('clamps the range to the course', () => {
    const samples = sampleProfile(course, 3500, 10_000, 1000);
    expect(samples.map((s) => s.distanceM)).toEqual([3500, 4000]);
  });

  test('rejects a non-positive step', () => {
    expect(() => sampleProfile(course, 0, 100, 0)).toThrow(RangeError);
  });
});
