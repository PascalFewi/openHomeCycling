import { describe, expect, test } from 'vitest';
import { lv95ToWgs84 } from './lv95.ts';
import { createTrack, positionAt, resampleTrack } from './track.ts';

/** GPS coordinates for points given in LV95, so tests can reason in metres. */
const at = (e: number, n: number) => lv95ToWgs84(e, n);

// An L-shaped track: 300 m east, then 400 m north.
const corner = createTrack([
  at(2_600_000, 1_200_000),
  at(2_600_300, 1_200_000),
  at(2_600_300, 1_200_400),
]);

describe('createTrack', () => {
  test('measures distance in the LV95 plane', () => {
    expect(corner.lengthM).toBeCloseTo(700, 1);
    expect(corner.points.map((p) => Math.round(p.distanceM))).toEqual([0, 300, 700]);
  });

  test('drops repeated points', () => {
    const p = at(2_600_000, 1_200_000);
    const track = createTrack([p, p, at(2_600_100, 1_200_000), at(2_600_100, 1_200_000)]);
    expect(track.points).toHaveLength(2);
  });

  test('rejects too few distinct points and invalid coordinates', () => {
    const p = at(2_600_000, 1_200_000);
    expect(() => createTrack([p])).toThrow(RangeError);
    expect(() => createTrack([p, p])).toThrow(RangeError);
    expect(() => createTrack([p, { lat: 95, lon: 8 }])).toThrow(RangeError);
    expect(() => createTrack([p, { lat: Number.NaN, lon: 8 }])).toThrow(RangeError);
  });
});

describe('positionAt', () => {
  test('interpolates along the track and reports the direction of travel', () => {
    const first = positionAt(corner, 150);
    const expected = at(2_600_150, 1_200_000);
    expect(first.lat).toBeCloseTo(expected.lat, 7);
    expect(first.lon).toBeCloseTo(expected.lon, 7);
    expect(first.bearingDeg).toBeCloseTo(90, 6); // east

    const second = positionAt(corner, 500);
    const expectedSecond = at(2_600_300, 1_200_200);
    expect(second.lat).toBeCloseTo(expectedSecond.lat, 7);
    expect(second.bearingDeg).toBeCloseTo(0, 6); // north
  });

  test('clamps to the ends', () => {
    expect(positionAt(corner, -10).lat).toBeCloseTo(corner.points[0]!.lat, 9);
    expect(positionAt(corner, 9999).lat).toBeCloseTo(corner.points[2]!.lat, 9);
  });
});

describe('resampleTrack', () => {
  test('gives evenly spaced points including both ends and the same shape', () => {
    const resampled = resampleTrack(corner, 100);
    expect(resampled.points).toHaveLength(8);
    expect(resampled.points.map((p) => Math.round(p.distanceM))).toEqual([
      0, 100, 200, 300, 400, 500, 600, 700,
    ]);
    // The corner is kept because it falls on a sample.
    expect(resampled.points[3]!.e).toBeCloseTo(2_600_300, 3);
    expect(resampled.points[3]!.n).toBeCloseTo(1_200_000, 3);
    expect(resampled.lengthM).toBe(corner.lengthM);
  });

  test('adjusts the spacing to fit the length exactly', () => {
    const resampled = resampleTrack(corner, 300);
    const steps = resampled.points
      .slice(1)
      .map((p, i) => p.distanceM - resampled.points[i]!.distanceM);
    for (const step of steps) expect(step).toBeCloseTo(700 / 2, 6);
  });

  test('a track shorter than the spacing keeps its two ends', () => {
    expect(resampleTrack(corner, 5000).points).toHaveLength(2);
  });

  test('rejects a non-positive spacing', () => {
    expect(() => resampleTrack(corner, 0)).toThrow(RangeError);
  });
});
