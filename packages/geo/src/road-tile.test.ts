import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { decodeRoadTile, RoadTileError } from './road-tile.ts';
import { encodeRoadTile } from './test-roads.ts';

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);

describe('decodeRoadTile', () => {
  test('reads the tile written by the Python pipeline', () => {
    const edges = decodeRoadTile(new Uint8Array(readFileSync(fixture('road-tile.bin'))));
    const expected = JSON.parse(readFileSync(fixture('road-tile.json'), 'utf8')) as {
      points: number[];
      profileD: number[];
      profileZ: number[];
    }[];
    expect(edges).toHaveLength(expected.length);
    for (const [i, edge] of edges.entries()) {
      const want = expected[i]!;
      expect({
        ...edge,
        points: [...edge.points],
        profileD: [...edge.profileD],
        profileZ: [...edge.profileZ],
      }).toEqual({
        ...want,
        points: want.points.map((v) => expect.closeTo(v, 6)),
        profileD: want.profileD.map((v) => expect.closeTo(v, 6)),
        profileZ: want.profileZ.map((v) => expect.closeTo(v, 6)),
      });
    }
  });

  test('round-trips the test encoder', () => {
    const bytes = encodeRoadTile([
      {
        id: 7,
        u: 3,
        v: 1,
        points: [
          { e: 2600000, n: 1200000 },
          { e: 2600030, n: 1200040 },
        ],
        heights: [400, 404.5],
        backward: false,
        surface: 'unpaved',
        structure: 'tunnel',
        roadClass: 'footway',
        name: 'Gasse',
      },
    ]);
    const [edge] = decodeRoadTile(bytes);
    expect(edge).toMatchObject({
      id: 7,
      u: 3,
      v: 1,
      forward: true,
      backward: false,
      surface: 'unpaved',
      structure: 'tunnel',
      roadClass: 'footway',
      name: 'Gasse',
      lengthM: 50,
    });
    expect([...edge!.profileZ]).toEqual([400, 404.5]);
  });

  test('rejects other data and newer versions', () => {
    expect(() => decodeRoadTile(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(RoadTileError);
    const bytes = encodeRoadTile([]);
    bytes[4] = 2;
    expect(() => decodeRoadTile(bytes)).toThrow(/version 2/);
    expect(() => decodeRoadTile(encodeRoadTile([]).subarray(0, 4))).toThrow(RoadTileError);
  });
});
