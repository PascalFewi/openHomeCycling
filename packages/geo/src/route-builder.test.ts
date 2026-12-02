import { beforeEach, describe, expect, test, vi } from 'vitest';
import { lv95ToWgs84 } from './lv95.ts';
import { buildRoute, RouteOutsideSwitzerlandError } from './route-builder.ts';
import { OVERPASS_URL } from './structures.ts';
import { resetRequestSpacing } from './swisstopo.ts';

beforeEach(() => resetRequestSpacing());

const E0 = 2_700_000;
const N0 = 1_150_000;

/** 500 m due east, climbing 5 %, with a 30 m tall "mountain" over a tunnel from 200 to 300 m. */
function services(options: { overpass?: 'ok' | 'down' } = {}) {
  const calls: string[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push(String(url));
    if (String(url) === OVERPASS_URL) {
      if (options.overpass === 'down') return new Response('', { status: 504 });
      const a = lv95ToWgs84(E0 + 200, N0);
      const b = lv95ToWgs84(E0 + 300, N0);
      return Response.json({
        elements: [{ type: 'way', tags: { highway: 'primary', tunnel: 'yes' }, geometry: [a, b] }],
      });
    }
    const { coordinates } = JSON.parse(String(init?.body)) as { coordinates: [number, number][] };
    return Response.json(
      coordinates.map(([e, n]) => {
        const along = e - E0;
        const mountain = along > 200 && along < 300 ? 30 : 0;
        return { alts: { COMB: 1000 + 0.05 * along + mountain }, easting: e, northing: n };
      }),
    );
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

const input = {
  id: 'test',
  name: 'Test',
  attribution: ['Route by the test'],
  coordinates: [lv95ToWgs84(E0, N0), lv95ToWgs84(E0 + 500, N0)],
};

describe('buildRoute', () => {
  test('samples every 10 m and removes the tunnel’s mountain', async () => {
    const { fetch } = services();
    const built = await buildRoute(input, { fetch });
    expect(built.file.points).toHaveLength(51);
    expect(built.correctedStructures).toBe(1);
    expect(built.structureWarning).toBeUndefined();
    const heights = built.file.points.map((p) => p[2]);
    heights.forEach((h, i) => expect(h).toBeCloseTo(1000 + 0.05 * i * 10, 0));
    expect(built.file.attribution).toEqual([
      'Route by the test',
      'Elevation © swisstopo (swissALTI3D)',
      'Bridges and tunnels © OpenStreetMap contributors, ODbL',
    ]);
  });

  test('still builds the route if OpenStreetMap cannot be reached', async () => {
    const { fetch } = services({ overpass: 'down' });
    const built = await buildRoute(input, { fetch });
    expect(built.correctedStructures).toBe(0);
    expect(built.structureWarning).toMatch(/could not be looked up/);
    expect(Math.max(...built.file.points.map((p) => p[2]))).toBeGreaterThan(1025);
    expect(built.file.attribution).not.toContain(
      'Bridges and tunnels © OpenStreetMap contributors, ODbL',
    );
  });

  test('rejects a route outside Switzerland before calling any service', async () => {
    const { fetch, calls } = services();
    const paris = {
      ...input,
      coordinates: [
        { lat: 48.85, lon: 2.35 },
        { lat: 48.86, lon: 2.36 },
      ],
    };
    await expect(buildRoute(paris, { fetch })).rejects.toThrow(RouteOutsideSwitzerlandError);
    expect(calls).toEqual([]);
  });

  test('reports progress for both steps', async () => {
    const { fetch } = services();
    const steps: string[] = [];
    await buildRoute(input, { fetch, onProgress: (step, done) => steps.push(`${step}:${done}`) });
    expect(steps).toEqual(['heights:1', 'structures:1']);
  });
});
