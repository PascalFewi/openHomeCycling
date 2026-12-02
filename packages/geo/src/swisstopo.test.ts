import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Lv95 } from './lv95.ts';
import {
  chunkRanges,
  type ElevationCache,
  elevationCacheKey,
  ElevationError,
  fetchElevations,
  matchSamples,
  PROFILE_URL,
  resetRequestSpacing,
} from './swisstopo.ts';

beforeEach(() => resetRequestSpacing());
afterEach(() => vi.useRealTimers());

const line = (count: number): Lv95[] =>
  Array.from({ length: count }, (_, i) => ({ e: 2_600_000 + i * 10, n: 1_200_000 + i * 0.5 }));

/** A fake service: height is 500 m plus a tenth of the easting offset, like a steady climb. */
function fakeService() {
  const calls: { url: string; coordinates: number[][] }[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const geometry = JSON.parse(String(init?.body)) as { coordinates: number[][] };
    calls.push({ url: String(url), coordinates: geometry.coordinates });
    const samples = geometry.coordinates.map(([e, n]) => ({
      alts: { COMB: 500 + (e! - 2_600_000) / 10, DTM2: null, DTM25: null },
      dist: 0,
      easting: e,
      northing: n,
    }));
    return new Response(JSON.stringify(samples), { status: 200 });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

function memoryCache(): ElevationCache & { store: Map<string, number[]> } {
  const store = new Map<string, number[]>();
  return {
    store,
    get: (key) => Promise.resolve(store.get(key)),
    set: (key, value) => {
      store.set(key, value);
      return Promise.resolve();
    },
  };
}

describe('chunkRanges', () => {
  test('one request when everything fits', () => {
    expect(chunkRanges(2, 5000)).toEqual([[0, 2]]);
    expect(chunkRanges(5000, 5000)).toEqual([[0, 5000]]);
  });

  test('overlaps by one point so every request is a line', () => {
    expect(chunkRanges(5001, 5000)).toEqual([
      [0, 5000],
      [4999, 5001],
    ]);
    expect(chunkRanges(12, 5)).toEqual([
      [0, 5],
      [4, 9],
      [8, 12],
    ]);
  });
});

describe('fetchElevations', () => {
  test('posts the points as a line and returns a height per point', async () => {
    const service = fakeService();
    const points = line(4);
    const heights = await fetchElevations(points, { fetch: service.fetch, minIntervalMs: 0 });
    expect(heights).toEqual([500, 501, 502, 503]);
    expect(service.calls).toHaveLength(1);
    expect(service.calls[0]!.url).toBe(`${PROFILE_URL}?sr=2056&nb_points=4`);
    expect(service.calls[0]!.coordinates[1]).toEqual([2_600_010, 1_200_000.5]);
  });

  test('splits long routes into requests of at most 5000 points, in order', async () => {
    const service = fakeService();
    const points = line(12_001);
    const heights = await fetchElevations(points, { fetch: service.fetch, minIntervalMs: 0 });
    expect(service.calls.map((c) => c.coordinates.length)).toEqual([5000, 5000, 2003]);
    expect(heights).toHaveLength(12_001);
    heights.forEach((h, i) => expect(h).toBeCloseTo(500 + i));
  });

  test('spaces requests apart', async () => {
    vi.useFakeTimers();
    const service = fakeService();
    const done = fetchElevations(line(6000), { fetch: service.fetch, minIntervalMs: 2000 });
    await vi.advanceTimersByTimeAsync(10);
    expect(service.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(service.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(600);
    expect(service.calls).toHaveLength(2);
    await done;
  });

  test('reports progress', async () => {
    const service = fakeService();
    const progress: number[] = [];
    await fetchElevations(line(7000), {
      fetch: service.fetch,
      minIntervalMs: 0,
      onProgress: (p) => progress.push(p),
    });
    expect(progress).toEqual([5000 / 7000, 1]);
  });

  test('uses the cache and fills it', async () => {
    const service = fakeService();
    const cache = memoryCache();
    const points = line(10);
    const first = await fetchElevations(points, { fetch: service.fetch, cache, minIntervalMs: 0 });
    const second = await fetchElevations(points, { fetch: service.fetch, cache, minIntervalMs: 0 });
    expect(second).toEqual(first);
    expect(service.calls).toHaveLength(1);
    expect(cache.store.size).toBe(1);
  });

  test('turns network and HTTP failures into ElevationError', async () => {
    const offline = (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch;
    await expect(fetchElevations(line(3), { fetch: offline, minIntervalMs: 0 })).rejects.toThrow(
      ElevationError,
    );
    const busy = (() => Promise.resolve(new Response('', { status: 429 }))) as typeof fetch;
    await expect(fetchElevations(line(3), { fetch: busy, minIntervalMs: 0 })).rejects.toThrow(
      /answered 429/,
    );
  });

  test('can be cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const service = fakeService();
    await expect(
      fetchElevations(line(3), {
        fetch: service.fetch,
        minIntervalMs: 0,
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    expect(service.calls).toHaveLength(0);
  });

  test('rejects fewer than two points', async () => {
    await expect(fetchElevations(line(1))).rejects.toThrow(RangeError);
  });
});

describe('matchSamples', () => {
  const chunk = line(3);

  test('matches coordinates the service rounded to the centimetre', () => {
    // Real case: 2670880.546 was sent as 2670880.55 and must still match.
    const points = [
      { e: 2_670_875.729, n: 1_157_174.039 },
      { e: 2_670_880.546, n: 1_157_165.373 },
      { e: 2_670_882.135, n: 1_157_155.629 },
    ];
    const samples = [
      { alts: { COMB: 1761.1 }, easting: 2_670_875.73, northing: 1_157_174.04 },
      { alts: { COMB: 1761.7 }, easting: 2_670_880.55, northing: 1_157_165.37 },
      { alts: { COMB: 1762.3 }, easting: 2_670_882.13, northing: 1_157_155.63 },
    ];
    expect(matchSamples(points, samples)).toEqual([1761.1, 1761.7, 1762.3]);
  });

  test('a line that comes back on itself matches in order', () => {
    const points = [
      { e: 0, n: 0 },
      { e: 10, n: 0 },
      { e: 0, n: 0.2 },
    ];
    const samples = points.map((p, i) => ({
      alts: { COMB: 100 + i },
      easting: p.e,
      northing: p.n,
    }));
    expect(matchSamples(points, samples)).toEqual([100, 101, 102]);
  });

  test('ignores extra points the service added', () => {
    const samples = [
      { alts: { COMB: 100 }, easting: chunk[0]!.e, northing: chunk[0]!.n },
      { alts: { COMB: 999 }, easting: chunk[0]!.e + 5, northing: chunk[0]!.n },
      { alts: { COMB: 101 }, easting: chunk[1]!.e, northing: chunk[1]!.n },
      { alts: { COMB: 102 }, easting: chunk[2]!.e, northing: chunk[2]!.n },
    ];
    expect(matchSamples(chunk, samples)).toEqual([100, 101, 102]);
  });

  test('falls back to DTM2 and fails if a point is missing', () => {
    const samples = [
      { alts: { COMB: null, DTM2: 100 }, easting: chunk[0]!.e, northing: chunk[0]!.n },
      { alts: { COMB: 101 }, easting: chunk[1]!.e, northing: chunk[1]!.n },
    ];
    expect(() => matchSamples(chunk, samples)).toThrow(/point 2/);
    expect(matchSamples(chunk.slice(0, 2), samples)).toEqual([100, 101]);
  });
});

describe('elevationCacheKey', () => {
  test('is stable, depends on every point, and ignores sub-centimetre noise', () => {
    const points = line(100);
    expect(elevationCacheKey(points)).toBe(elevationCacheKey(line(100)));
    const moved = points.map((p, i) => (i === 50 ? { e: p.e + 1, n: p.n } : p));
    expect(elevationCacheKey(moved)).not.toBe(elevationCacheKey(points));
    const jitter = points.map((p) => ({ e: p.e + 0.001, n: p.n }));
    expect(elevationCacheKey(jitter)).toBe(elevationCacheKey(points));
  });
});
