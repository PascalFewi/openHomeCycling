/**
 * Client for swisstopo's elevation profile service (api3.geo.admin.ch, profile.json).
 *
 * The service returns heights from swissALTI3D (2 m grid) for the points of a line. Given
 * exactly as many sample points as the line has vertices, it returns heights at those vertices,
 * so the caller decides where heights are taken. One request takes up to 5000 points.
 *
 * Use is free under geo.admin.ch's fair-use terms. Requests are spaced out, and results should
 * be cached so a route is only fetched once.
 */
import type { Lv95 } from './lv95.ts';

export const PROFILE_URL = 'https://api3.geo.admin.ch/rest/services/profile.json';
export const MAX_POINTS_PER_REQUEST = 5000;

/** Stores fetched heights, keyed by a hash of the points they belong to. */
export interface ElevationCache {
  get(key: string): Promise<number[] | undefined>;
  set(key: string, elevationsM: number[]): Promise<void>;
}

export interface FetchElevationsOptions {
  cache?: ElevationCache;
  fetch?: typeof globalThis.fetch;
  /** Smallest gap between two requests, in milliseconds. Default 2000. */
  minIntervalMs?: number;
  signal?: AbortSignal;
  /** Called after each request with the share of points done, 0 to 1. */
  onProgress?: (done: number) => void;
}

export class ElevationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ElevationError';
  }
}

interface ProfileSample {
  alts: { COMB?: number | null; DTM2?: number | null; DTM25?: number | null };
  easting: number;
  northing: number;
}

/** Shared across calls so that separate routes do not add up to a burst of requests. */
let lastRequestAt = Number.NEGATIVE_INFINITY;

/** Heights in metres above sea level for each point, in the same order. */
export async function fetchElevations(
  points: readonly Lv95[],
  options: FetchElevationsOptions = {},
): Promise<number[]> {
  if (points.length < 2) throw new RangeError('At least two points are needed');
  const key = elevationCacheKey(points);
  const cached = await options.cache?.get(key);
  if (cached?.length === points.length) return cached;

  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const minIntervalMs = options.minIntervalMs ?? 2000;
  const elevations: number[] = [];

  for (const [start, end] of chunkRanges(points.length, MAX_POINTS_PER_REQUEST)) {
    await waitTurn(minIntervalMs, options.signal);
    const chunk = points.slice(start, end);
    const heights = await requestProfile(chunk, doFetch, options.signal);
    // Chunks after the first begin one point early so every request is a valid line; drop it.
    elevations.push(...(start === 0 ? heights : heights.slice(elevations.length - start)));
    options.onProgress?.(end / points.length);
  }

  await options.cache?.set(key, elevations);
  return elevations;
}

/**
 * Split `count` points into request ranges of at most `max`. Every range after the first
 * starts on the last point of the one before, so each holds at least two points.
 */
export function chunkRanges(count: number, max: number): [number, number][] {
  const ranges: [number, number][] = [];
  let start = 0;
  while (start < count - 1 || ranges.length === 0) {
    const end = Math.min(count, start + max);
    ranges.push([start, end]);
    if (end === count) break;
    start = end - 1;
  }
  return ranges;
}

async function requestProfile(
  chunk: readonly Lv95[],
  doFetch: typeof globalThis.fetch,
  signal: AbortSignal | undefined,
): Promise<number[]> {
  const url = `${PROFILE_URL}?sr=2056&nb_points=${chunk.length}`;
  const body = JSON.stringify({
    type: 'LineString',
    coordinates: chunk.map(({ e, n }) => [round(e, 2), round(n, 2)]),
  });

  let response: Response;
  try {
    response = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ElevationError('Could not reach the swisstopo elevation service', { cause: error });
  }
  if (!response.ok) {
    throw new ElevationError(`The swisstopo elevation service answered ${response.status}`);
  }
  const samples = (await response.json()) as ProfileSample[];
  return matchSamples(chunk, samples);
}

/** How far a returned sample may be from the requested point; coordinates come back rounded. */
const MATCH_TOLERANCE_M = 0.5;

/**
 * Pick the height for each requested point out of the response.
 *
 * The service returns the requested points in order, with coordinates rounded to the
 * centimetre, and may add points of its own. Each requested point is matched to the nearest
 * sample at or after the previous match, so the walk follows the line.
 */
export function matchSamples(chunk: readonly Lv95[], samples: readonly ProfileSample[]): number[] {
  if (!Array.isArray(samples)) throw new ElevationError('Unexpected response from swisstopo');
  const usable = samples.flatMap((sample) => {
    const height = sample.alts?.COMB ?? sample.alts?.DTM2 ?? sample.alts?.DTM25;
    return typeof height === 'number' ? [{ e: sample.easting, n: sample.northing, height }] : [];
  });

  let cursor = 0;
  return chunk.map(({ e, n }, index) => {
    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let j = cursor; j < usable.length; j++) {
      const distance = Math.hypot(usable[j]!.e - e, usable[j]!.n - n);
      if (distance < bestDistance) {
        best = j;
        bestDistance = distance;
      } else if (distance > bestDistance + 50) {
        break; // moving away along the line
      }
    }
    if (best < 0 || bestDistance > MATCH_TOLERANCE_M) {
      throw new ElevationError(`swisstopo returned no height for point ${index}`);
    }
    cursor = best;
    return usable[best]!.height;
  });
}

/** Stable key for a list of points, rounded to 10 cm. */
export function elevationCacheKey(points: readonly Lv95[]): string {
  // cyrb53: a fast 53-bit string hash. Collisions are irrelevant at this scale.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  const mix = (value: number) => {
    h1 = Math.imul(h1 ^ value, 2654435761);
    h2 = Math.imul(h2 ^ value, 1597334677);
  };
  for (const { e, n } of points) {
    mix(Math.round(e * 10) | 0);
    mix(Math.round(n * 10) | 0);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `swisstopo-comb-v1:${points.length}:${hash.toString(36)}`;
}

/** Reset the request spacing. For tests. */
export function resetRequestSpacing(): void {
  lastRequestAt = Number.NEGATIVE_INFINITY;
}

async function waitTurn(minIntervalMs: number, signal: AbortSignal | undefined): Promise<void> {
  const wait = lastRequestAt + minIntervalMs - Date.now();
  if (wait > 0) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, wait);
      signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(signal.reason);
      });
    });
  }
  signal?.throwIfAborted();
  lastRequestAt = Date.now();
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
