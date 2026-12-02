import { describe, expect, test } from 'vitest';
import { lv95ToWgs84 } from './lv95.ts';
import {
  findStructureSpans,
  interpolateSpans,
  parseStructures,
  type Structure,
  structuresQuery,
} from './structures.ts';
import { createTrack, resampleTrack } from './track.ts';

const E0 = 2_700_000;
const N0 = 1_150_000;

// 1 km due east, sampled every 10 m.
const track = resampleTrack(createTrack([lv95ToWgs84(E0, N0), lv95ToWgs84(E0 + 1000, N0)]), 10);

const eastWest = (fromM: number, toM: number, offsetN = 0): Structure['points'] => [
  { e: E0 + fromM, n: N0 + offsetN },
  { e: E0 + toM, n: N0 + offsetN },
];

describe('findStructureSpans', () => {
  test('finds the stretch running along a structure', () => {
    const spans = findStructureSpans(track, [{ kind: 'tunnel', points: eastWest(300, 500, 3) }]);
    expect(spans).toEqual([{ kind: 'tunnel', first: 30, last: 50 }]);
  });

  test('ignores a bridge that crosses over the route', () => {
    const crossing: Structure = {
      kind: 'bridge',
      points: [
        { e: E0 + 400, n: N0 - 100 },
        { e: E0 + 400, n: N0 + 100 },
      ],
    };
    expect(findStructureSpans(track, [crossing])).toEqual([]);
  });

  test('ignores structures beyond the tolerance', () => {
    expect(findStructureSpans(track, [{ kind: 'bridge', points: eastWest(300, 500, 25) }])).toEqual(
      [],
    );
  });

  test('finds several structures and keeps them apart', () => {
    const spans = findStructureSpans(track, [
      { kind: 'bridge', points: eastWest(100, 150, 3) },
      { kind: 'tunnel', points: eastWest(700, 900, -3) },
    ]);
    expect(spans.map((s) => [s.kind, s.first, s.last])).toEqual([
      ['bridge', 10, 15],
      ['tunnel', 70, 90],
    ]);
  });
});

describe('interpolateSpans', () => {
  const distances = [0, 10, 20, 30, 40, 50];

  test('replaces a tunnel’s mountain with a straight line', () => {
    const heights = [800, 801, 830, 845, 804, 805];
    const fixed = interpolateSpans(distances, heights, [{ kind: 'tunnel', first: 2, last: 3 }]);
    expect(fixed).toEqual([800, 801, 802, 803, 804, 805]);
  });

  test('fills a bridge’s valley', () => {
    const heights = [500, 500, 470, 465, 500, 500];
    const fixed = interpolateSpans(distances, heights, [{ kind: 'bridge', first: 2, last: 3 }]);
    expect(fixed).toEqual([500, 500, 500, 500, 500, 500]);
  });

  test('holds level when a span reaches an end of the route', () => {
    const heights = [450, 470, 500, 501, 502, 503];
    expect(interpolateSpans(distances, heights, [{ kind: 'bridge', first: 0, last: 1 }])).toEqual([
      500, 500, 500, 501, 502, 503,
    ]);
  });
});

describe('Overpass', () => {
  test('the query asks for road bridges and tunnels along the route', () => {
    const query = structuresQuery(track);
    expect(query).toContain('way(around:20,');
    expect(query).toContain('[highway][bridge][bridge!="no"]');
    expect(query).toContain('[highway][tunnel][tunnel!="no"]');
    expect(query).toContain('out tags geom');
    // Thinned to about one point every 50 m: 1 km gives 21 points.
    const coordinates = /around:20,([^)]*)\)/.exec(query)![1]!.split(',');
    expect(coordinates.length / 2).toBe(21);
  });

  test('parses ways into structures and skips anything else', () => {
    const structures = parseStructures({
      elements: [
        {
          type: 'way',
          tags: { highway: 'primary', tunnel: 'yes' },
          geometry: [
            { lat: 46.9, lon: 8.98 },
            { lat: 46.91, lon: 8.98 },
          ],
        },
        {
          type: 'way',
          tags: { highway: 'primary', bridge: 'viaduct' },
          geometry: [
            { lat: 46.9, lon: 8.9 },
            { lat: 46.9, lon: 8.91 },
          ],
        },
        {
          type: 'way',
          tags: { highway: 'primary', bridge: 'no' },
          geometry: [
            { lat: 46.9, lon: 8.9 },
            { lat: 46.9, lon: 8.91 },
          ],
        },
        {
          type: 'way',
          tags: { highway: 'primary', tunnel: 'yes' },
          geometry: [{ lat: 46.9, lon: 8.9 }],
        },
        { type: 'node' },
      ],
    });
    expect(structures.map((s) => s.kind)).toEqual(['tunnel', 'bridge']);
    expect(structures[0]!.points[0]!.e).toBeGreaterThan(2_400_000);
  });
});
