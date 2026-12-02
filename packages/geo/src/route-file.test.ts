import { describe, expect, test } from 'vitest';
import { lv95ToWgs84 } from './lv95.ts';
import { prepareRoute, type RouteFile } from './route-file.ts';

function climbFile(): RouteFile {
  // 2 km due north, climbing 6 % with ±1 m noise, sampled every 10 m.
  const points: [number, number, number][] = [];
  for (let i = 0; i <= 200; i++) {
    const { lat, lon } = lv95ToWgs84(2_700_000, 1_150_000 + i * 10);
    points.push([lat, lon, 1000 + i * 0.6 + (i % 2 === 0 ? 1 : -1)]);
  }
  return {
    version: 1,
    id: 'test-climb',
    name: 'Test climb',
    attribution: ['test data'],
    spacingM: 10,
    points,
  };
}

describe('prepareRoute', () => {
  test('builds the track and a smoothed profile', () => {
    const route = prepareRoute(climbFile());
    expect(route.name).toBe('Test climb');
    expect(route.lengthM).toBeCloseTo(2000, 0);
    expect(route.profile).toHaveLength(201);
    expect(route.profile[100]!.distanceM).toBeCloseTo(1000, 0);
    // 120 m of real climbing; the noise would add about 100 m more without smoothing.
    expect(route.ascentM).toBeGreaterThan(110);
    expect(route.ascentM).toBeLessThan(130);
  });

  test('keeps heights aligned when repeated points are dropped', () => {
    const file = climbFile();
    file.points.splice(50, 0, [...file.points[50]!]);
    file.points.splice(120, 0, [...file.points[120]!]);
    const route = prepareRoute(file);
    expect(route.track.points).toHaveLength(201);
    expect(route.profile.at(-1)!.elevationM).toBeCloseTo(
      prepareRoute(climbFile()).profile.at(-1)!.elevationM,
      6,
    );
  });

  test('rejects unknown versions and empty routes', () => {
    expect(() => prepareRoute({ ...climbFile(), version: 2 as 1 })).toThrow(/version/);
    expect(() => prepareRoute({ ...climbFile(), points: [] })).toThrow(/two points/);
  });
});
