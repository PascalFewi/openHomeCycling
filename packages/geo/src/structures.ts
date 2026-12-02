/**
 * Correcting road heights on bridges and in tunnels.
 *
 * A terrain model describes the ground, not the road: on a bridge it gives the valley floor,
 * in a tunnel the mountain above. Both show up as a sudden wall or hole in the profile. The
 * fix is to find the stretches of the route that run along a bridge or tunnel, and replace
 * their heights with a straight line between the two ends, where the road meets the ground.
 *
 * Structures come from OpenStreetMap through the Overpass API.
 */
import { type Lv95, wgs84ToLv95 } from './lv95.ts';
import type { Track } from './track.ts';

export type StructureKind = 'bridge' | 'tunnel';

/** A bridge or tunnel as a line in LV95. */
export interface Structure {
  kind: StructureKind;
  points: Lv95[];
}

export interface StructureSpan {
  kind: StructureKind;
  /** Index of the first and last track point on the structure. */
  first: number;
  last: number;
}

export interface MatchOptions {
  /** How far a route point may be from the structure's centre line. Default 10 m. */
  toleranceM?: number;
  /** Largest angle between route and structure to count as running along it. Default 30°. */
  maxAngleDeg?: number;
}

const CELL_M = 50;

/**
 * Find the stretches of a track that run along a structure. Requiring the directions to agree
 * keeps a road that passes *under* a bridge, or over a tunnel, from being mistaken for one on it.
 */
export function findStructureSpans(
  track: Track,
  structures: readonly Structure[],
  options: MatchOptions = {},
): StructureSpan[] {
  const tolerance = options.toleranceM ?? 10;
  const minCos = Math.cos(((options.maxAngleDeg ?? 30) * Math.PI) / 180);

  // Spatial grid of structure segments so each point only checks nearby ones.
  const grid = new Map<string, { kind: StructureKind; a: Lv95; b: Lv95 }[]>();
  for (const structure of structures) {
    for (let i = 1; i < structure.points.length; i++) {
      const a = structure.points[i - 1]!;
      const b = structure.points[i]!;
      const segment = { kind: structure.kind, a, b };
      for (const cell of cellsCovering(a, b, tolerance)) {
        let list = grid.get(cell);
        if (!list) grid.set(cell, (list = []));
        list.push(segment);
      }
    }
  }

  const { points } = track;
  const kinds: (StructureKind | null)[] = points.map((p, i) => {
    const before = points[Math.max(0, i - 1)]!;
    const after = points[Math.min(points.length - 1, i + 1)]!;
    const dirE = after.e - before.e;
    const dirN = after.n - before.n;
    const dirLength = Math.hypot(dirE, dirN);
    for (const segment of grid.get(cellKey(p.e, p.n)) ?? []) {
      if (distanceToSegment(p, segment.a, segment.b) > tolerance) continue;
      const segE = segment.b.e - segment.a.e;
      const segN = segment.b.n - segment.a.n;
      const segLength = Math.hypot(segE, segN);
      if (dirLength === 0 || segLength === 0) continue;
      const cos = Math.abs(dirE * segE + dirN * segN) / (dirLength * segLength);
      if (cos >= minCos) return segment.kind;
    }
    return null;
  });

  const spans: StructureSpan[] = [];
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    if (!kind) continue;
    let last = i;
    while (last + 1 < kinds.length && kinds[last + 1] === kind) last++;
    spans.push({ kind, first: i, last });
    i = last;
  }
  return spans;
}

/**
 * Replace heights over each span with a straight line between the points just outside it.
 * A span that reaches the start or end of the route is held level with its one outside point.
 */
export function interpolateSpans(
  distancesM: readonly number[],
  elevationsM: readonly number[],
  spans: readonly StructureSpan[],
): number[] {
  const result = [...elevationsM];
  for (const { first, last } of spans) {
    const left = first - 1;
    const right = last + 1;
    const hasLeft = left >= 0;
    const hasRight = right < result.length;
    if (!hasLeft && !hasRight) continue;
    for (let i = first; i <= last; i++) {
      if (hasLeft && hasRight) {
        const t = (distancesM[i]! - distancesM[left]!) / (distancesM[right]! - distancesM[left]!);
        result[i] = result[left]! + t * (result[right]! - result[left]!);
      } else {
        result[i] = hasLeft ? result[left]! : result[right]!;
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Overpass
// ---------------------------------------------------------------------------------------------

export const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

/**
 * Overpass query for road bridges and tunnels within `radiusM` of a line. The line is thinned
 * to about one point every 50 m, which keeps the query small without missing structures.
 */
export function structuresQuery(track: Track, radiusM = 20): string {
  const coordinates: string[] = [];
  let lastKept = Number.NEGATIVE_INFINITY;
  for (const [i, p] of track.points.entries()) {
    if (p.distanceM - lastKept >= 50 || i === track.points.length - 1) {
      coordinates.push(`${p.lat.toFixed(6)},${p.lon.toFixed(6)}`);
      lastKept = p.distanceM;
    }
  }
  const around = `around:${radiusM},${coordinates.join(',')}`;
  return (
    '[out:json][timeout:60];(' +
    `way(${around})[highway][bridge][bridge!="no"];` +
    `way(${around})[highway][tunnel][tunnel!="no"];` +
    ');out tags geom;'
  );
}

interface OverpassWay {
  type: string;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

/** Turn an Overpass response into structures. */
export function parseStructures(response: { elements?: OverpassWay[] }): Structure[] {
  const structures: Structure[] = [];
  for (const element of response.elements ?? []) {
    if (element.type !== 'way' || !element.geometry || element.geometry.length < 2) continue;
    const tags = element.tags ?? {};
    const kind: StructureKind | null =
      tags.tunnel && tags.tunnel !== 'no'
        ? 'tunnel'
        : tags.bridge && tags.bridge !== 'no'
          ? 'bridge'
          : null;
    if (!kind) continue;
    structures.push({ kind, points: element.geometry.map((g) => wgs84ToLv95(g.lat, g.lon)) });
  }
  return structures;
}

export async function fetchStructures(
  track: Track,
  options: { fetch?: typeof globalThis.fetch; signal?: AbortSignal } = {},
): Promise<Structure[]> {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const response = await doFetch(OVERPASS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `data=${encodeURIComponent(structuresQuery(track))}`,
    signal: options.signal,
  });
  if (!response.ok) throw new Error(`Overpass answered ${response.status}`);
  return parseStructures((await response.json()) as { elements?: OverpassWay[] });
}

// ---------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------

function cellKey(e: number, n: number): string {
  return `${Math.floor(e / CELL_M)}/${Math.floor(n / CELL_M)}`;
}

function* cellsCovering(a: Lv95, b: Lv95, margin: number): Generator<string> {
  const minE = Math.floor((Math.min(a.e, b.e) - margin) / CELL_M);
  const maxE = Math.floor((Math.max(a.e, b.e) + margin) / CELL_M);
  const minN = Math.floor((Math.min(a.n, b.n) - margin) / CELL_M);
  const maxN = Math.floor((Math.max(a.n, b.n) + margin) / CELL_M);
  for (let e = minE; e <= maxE; e++) for (let n = minN; n <= maxN; n++) yield `${e}/${n}`;
}

function distanceToSegment(p: Lv95, a: Lv95, b: Lv95): number {
  const abE = b.e - a.e;
  const abN = b.n - a.n;
  const lengthSq = abE * abE + abN * abN;
  const t =
    lengthSq === 0
      ? 0
      : Math.max(0, Math.min(1, ((p.e - a.e) * abE + (p.n - a.n) * abN) / lengthSq));
  return Math.hypot(p.e - (a.e + t * abE), p.n - (a.n + t * abN));
}
