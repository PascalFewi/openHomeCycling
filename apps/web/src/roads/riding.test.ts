import { prepareRoute, RoadPath, type RoadEdge } from '@ohc/geo';
import { describe, expect, test } from 'vitest';
import { en } from '../i18n/en.ts';
import { compass, headingAt, roadName, routeFileFromPath } from './riding.ts';

function edge(
  points: [number, number][],
  heights: number[],
  name: string | null = 'Weg',
): RoadEdge {
  const flat = new Float64Array(points.flat());
  const d = [0];
  for (let i = 1; i < points.length; i++) {
    d.push(
      d[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]),
    );
  }
  return {
    id: 1,
    u: 0,
    v: 1,
    forward: true,
    backward: true,
    surface: 'paved',
    structure: 'ground',
    roadClass: 'residential',
    name,
    points: flat,
    profileD: new Float64Array(d),
    profileZ: new Float64Array(heights),
    lengthM: d.at(-1)!,
  };
}

describe('riding helpers', () => {
  test('compass directions', () => {
    expect([0, 44, 46, 90, 180, 225, 315, 359, -90].map((b) => compass(b, en))).toEqual([
      'north',
      'north-east',
      'north-east',
      'east',
      'south',
      'south-west',
      'north-west',
      'north',
      'west',
    ]);
  });

  test('roads without a name are described by their kind', () => {
    expect(roadName({ name: 'Klausenstrasse', roadClass: 'primary' }, en)).toBe('Klausenstrasse');
    expect(roadName({ name: null, roadClass: 'track' }, en)).toBe('a farm track');
    expect(roadName({ name: null, roadClass: 'residential' }, en)).toBe('an unnamed road');
  });

  test('heading along a road in either direction', () => {
    const road = edge(
      [
        [2600000, 1200000],
        [2600100, 1200000],
      ],
      [500, 500],
    );
    const point = { edge: road, alongM: 40, offsetM: 0 };
    expect(headingAt(point, true)).toBeCloseTo(90);
    expect(headingAt(point, false)).toBeCloseTo(270);
  });

  test('a planned path becomes a route file with the dataset heights', () => {
    const road = edge(
      [
        [2600000, 1200000],
        [2600000, 1201000],
      ],
      [500, 600],
    );
    // From 100 m along the road to 600 m along it.
    const path = new RoadPath([{ edge: road, forward: true, startM: -100 }], 500);
    const file = routeFileFromPath(path, 'Up the hill', ['© test']);
    expect(file.points).toHaveLength(51);
    expect(file.points[0]![2]).toBeCloseTo(510);
    expect(file.points.at(-1)![2]).toBeCloseTo(560);
    const route = prepareRoute(file);
    expect(route.lengthM).toBeCloseTo(500, -1);
    expect(route.ascentM).toBeCloseTo(50, 0);
    expect(route.attribution).toEqual(['© test']);
    expect(file.id).toMatch(/^planned-/);
  });
});
