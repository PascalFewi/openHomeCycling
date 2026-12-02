/**
 * A path through the road network: roads ridden one after another, starting at a point on the
 * first road. Distances along the path are the engine's course distances; 0 is the start point.
 * Free riding grows a path as the rider goes; route planning produces a finished one.
 */
import { lv95ToWgs84 } from './lv95.ts';
import type { Lv95Point } from './road-network.ts';
import type { RoadEdge } from './road-tile.ts';
import type { Track, TrackPoint } from './track.ts';

/** A road ridden in one direction. */
export interface DirectedEdge {
  edge: RoadEdge;
  /** True when ridden from `u` to `v`. */
  forward: boolean;
}

export interface Leg extends DirectedEdge {
  /** Path distance where this leg starts. Negative for a first leg that starts mid-road. */
  startM: number;
}

export function startNode(d: DirectedEdge): number {
  return d.forward ? d.edge.u : d.edge.v;
}

export function endNode(d: DirectedEdge): number {
  return d.forward ? d.edge.v : d.edge.u;
}

/** Metres climbed riding a directed edge, from its profile. */
export function climbOf(d: DirectedEdge): number {
  return climbBetween(d.edge, d.forward ? 0 : d.edge.lengthM, d.forward ? d.edge.lengthM : 0);
}

/**
 * Metres climbed riding along an edge from `fromM` to `toM`, both measured from `u`; riding
 * towards `u` when `toM` is smaller.
 */
export function climbBetween(edge: RoadEdge, fromM: number, toM: number): number {
  const { profileD, profileZ } = edge;
  const lo = Math.min(fromM, toM);
  const hi = Math.max(fromM, toM);
  const heightAt = (d: number) => {
    let i = 1;
    while (i < profileD.length - 1 && profileD[i]! < d) i++;
    const d0 = profileD[i - 1]!;
    const d1 = profileD[i]!;
    const t = d1 > d0 ? Math.max(0, Math.min(1, (d - d0) / (d1 - d0))) : 0;
    return profileZ[i - 1]! + t * (profileZ[i]! - profileZ[i - 1]!);
  };
  // Heights from lo to hi: the two ends and every profile point between.
  const heights = [heightAt(lo)];
  for (let i = 0; i < profileD.length; i++) {
    if (profileD[i]! > lo && profileD[i]! < hi) heights.push(profileZ[i]!);
  }
  heights.push(heightAt(hi));
  let up = 0;
  let down = 0;
  for (let i = 1; i < heights.length; i++) {
    const step = heights[i]! - heights[i - 1]!;
    if (step > 0) up += step;
    else down -= step;
  }
  return toM >= fromM ? up : down;
}

export class RoadPath {
  protected readonly legList: Leg[];
  /** Where the path ends; Infinity for a path that is still growing at its last leg's end. */
  protected endM: number;

  constructor(legs: Leg[], endM = Infinity) {
    if (legs.length === 0) throw new RangeError('A path needs at least one road');
    this.legList = legs;
    this.endM = endM;
  }

  get legs(): readonly Leg[] {
    return this.legList;
  }

  /** Path distance known so far: to the destination, or to the end of the last leg. */
  get plannedM(): number {
    const last = this.legList.at(-1)!;
    return Math.min(this.endM, last.startM + last.edge.lengthM);
  }

  protected legIndexAt(distanceM: number): number {
    let low = 0;
    let high = this.legList.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.legList[mid]!.startM <= distanceM) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  /** Heights along the path from the start to `plannedM`, without repeated distances. */
  profile(): { distanceM: number; elevationM: number }[] {
    const end = this.plannedM;
    const out: { distanceM: number; elevationM: number }[] = [
      { distanceM: 0, elevationM: this.heightAt(0) },
    ];
    for (const leg of this.legList) {
      const { profileD, profileZ, lengthM } = leg.edge;
      const count = profileD.length;
      for (let k = 0; k < count; k++) {
        const i = leg.forward ? k : count - 1 - k;
        const distanceM = leg.startM + (leg.forward ? profileD[i]! : lengthM - profileD[i]!);
        if (distanceM <= out.at(-1)!.distanceM + 1e-6 || distanceM >= end - 1e-6) continue;
        out.push({ distanceM, elevationM: profileZ[i]! });
      }
    }
    if (end > out.at(-1)!.distanceM + 1e-6)
      out.push({ distanceM: end, elevationM: this.heightAt(end) });
    return out;
  }

  /** Terrain-model height (before the app's smoothing) at a path distance. */
  heightAt(distanceM: number): number {
    const leg = this.legList[this.legIndexAt(distanceM)]!;
    const along = Math.max(0, Math.min(leg.edge.lengthM, distanceM - leg.startM));
    const { profileD, profileZ, lengthM } = leg.edge;
    const d = leg.forward ? along : lengthM - along;
    let i = 1;
    while (i < profileD.length - 1 && profileD[i]! < d) i++;
    const d0 = profileD[i - 1]!;
    const d1 = profileD[i]!;
    const t = d1 > d0 ? (d - d0) / (d1 - d0) : 0;
    return profileZ[i - 1]! + t * (profileZ[i]! - profileZ[i - 1]!);
  }

  /** Map position and heading at a path distance. */
  positionAt(distanceM: number): Lv95Point & { bearingDeg: number } {
    const leg = this.legList[this.legIndexAt(distanceM)]!;
    return pointAlong(leg, Math.max(0, Math.min(leg.edge.lengthM, distanceM - leg.startM)));
  }

  /**
   * The path from the start to `toM` as a track whose distances are path distances, so recorded
   * positions map onto it exactly.
   */
  track(toM = this.plannedM): Track {
    const points = this.trackPoints(0, Math.max(toM, 0.01));
    return { points, lengthM: points.at(-1)!.distanceM };
  }

  /** Map coordinates of the path between two distances, for drawing. */
  line(fromM: number, toM: number): { lat: number; lon: number }[] {
    return this.trackPoints(Math.max(0, fromM), Math.min(toM, this.plannedM)).map(
      ({ lat, lon }) => ({ lat, lon }),
    );
  }

  protected trackPoints(fromM: number, toM: number): TrackPoint[] {
    const points: TrackPoint[] = [];
    const push = (distanceM: number, e: number, n: number) => {
      const previous = points.at(-1);
      if (previous && distanceM <= previous.distanceM + 1e-6) return;
      points.push({ ...lv95ToWgs84(e, n), e, n, distanceM });
    };
    const startAt = this.positionAt(fromM);
    push(fromM, startAt.e, startAt.n);
    for (const leg of this.legList) {
      if (leg.startM >= toM || leg.startM + leg.edge.lengthM <= fromM) continue;
      const p = leg.edge.points;
      const count = p.length / 2;
      const walked = edgeLineLengths(leg.edge);
      const scale = leg.edge.lengthM / (walked.at(-1)! || 1);
      for (let k = 0; k < count; k++) {
        const i = leg.forward ? k : count - 1 - k;
        const along = leg.forward ? walked[i]! * scale : leg.edge.lengthM - walked[i]! * scale;
        const distanceM = leg.startM + along;
        if (distanceM <= fromM || distanceM >= toM) continue;
        push(distanceM, p[2 * i]!, p[2 * i + 1]!);
      }
    }
    const endAt = this.positionAt(toM);
    push(toM, endAt.e, endAt.n);
    if (points.length < 2) {
      const only = points[0]!;
      points.push({ ...only, distanceM: only.distanceM + 0.01 });
    }
    return points;
  }
}

const lineLengths = new WeakMap<RoadEdge, number[]>();

/** Cumulative length of an edge's map line at each point. */
function edgeLineLengths(edge: RoadEdge): number[] {
  let cached = lineLengths.get(edge);
  if (!cached) {
    const p = edge.points;
    cached = [0];
    for (let i = 2; i < p.length; i += 2) {
      cached.push(cached.at(-1)! + Math.hypot(p[i]! - p[i - 2]!, p[i + 1]! - p[i - 1]!));
    }
    lineLengths.set(edge, cached);
  }
  return cached;
}

/**
 * Map point and heading at `alongM` from a leg's own start. The map line is shorter than the
 * road's measured length (it was simplified), so positions go by fraction of the length.
 */
function pointAlong(leg: DirectedEdge, alongM: number): Lv95Point & { bearingDeg: number } {
  const p = leg.edge.points;
  const walked = edgeLineLengths(leg.edge);
  const total = walked.at(-1)!;
  const fraction = leg.edge.lengthM > 0 ? alongM / leg.edge.lengthM : 0;
  const target = (leg.forward ? fraction : 1 - fraction) * total;
  let i = 1;
  while (i < walked.length - 1 && walked[i]! < target) i++;
  const span = walked[i]! - walked[i - 1]!;
  const t = span > 0 ? (target - walked[i - 1]!) / span : 0;
  const ae = p[2 * (i - 1)]!;
  const an = p[2 * (i - 1) + 1]!;
  const be = p[2 * i]!;
  const bn = p[2 * i + 1]!;
  const sign = leg.forward ? 1 : -1;
  const bearingDeg = ((Math.atan2(sign * (be - ae), sign * (bn - an)) * 180) / Math.PI + 360) % 360;
  return { e: ae + t * (be - ae), n: an + t * (bn - an), bearingDeg };
}
