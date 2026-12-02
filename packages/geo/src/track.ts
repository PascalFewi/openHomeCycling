import { type LatLon, lv95ToWgs84, wgs84ToLv95 } from './lv95.ts';

/** A point on a track, in both coordinate systems, with the distance from the start. */
export interface TrackPoint {
  lat: number;
  lon: number;
  e: number;
  n: number;
  distanceM: number;
}

/**
 * A path along the ground. Distances are measured in the LV95 plane, where a metre is a metre
 * to within a few parts in ten thousand across Switzerland.
 */
export interface Track {
  readonly points: readonly TrackPoint[];
  readonly lengthM: number;
}

export interface TrackPosition extends LatLon {
  /** Direction of travel in degrees clockwise from grid north. */
  bearingDeg: number;
}

/** Points closer together than this are treated as duplicates. */
const MIN_STEP_M = 0.01;

/** Build a track from GPS coordinates. Repeated points are dropped. */
export function createTrack(coordinates: readonly LatLon[]): Track {
  const points: TrackPoint[] = [];
  for (const [index, { lat, lon }] of coordinates.entries()) {
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180
    ) {
      throw new RangeError(`Coordinate ${index} is not a valid latitude and longitude`);
    }
    const { e, n } = wgs84ToLv95(lat, lon);
    const previous = points.at(-1);
    const step = previous ? Math.hypot(e - previous.e, n - previous.n) : 0;
    if (previous && step < MIN_STEP_M) continue;
    points.push({ lat, lon, e, n, distanceM: (previous?.distanceM ?? 0) + step });
  }
  if (points.length < 2) throw new RangeError('A track needs at least two distinct points');
  return { points, lengthM: points.at(-1)!.distanceM };
}

/** Index of the segment containing `distanceM`, clamped to the track. */
function segmentIndex(track: Track, distanceM: number): number {
  const { points } = track;
  let low = 0;
  let high = points.length - 2;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (points[mid]!.distanceM <= distanceM) low = mid;
    else high = mid - 1;
  }
  return low;
}

function interpolate(track: Track, distanceM: number): { e: number; n: number; index: number } {
  const d = Math.max(0, Math.min(track.lengthM, distanceM));
  const index = segmentIndex(track, d);
  const a = track.points[index]!;
  const b = track.points[index + 1]!;
  const t = (d - a.distanceM) / (b.distanceM - a.distanceM);
  return { e: a.e + t * (b.e - a.e), n: a.n + t * (b.n - a.n), index };
}

/** Where on the map a rider is after travelling `distanceM`, and which way they face. */
export function positionAt(track: Track, distanceM: number): TrackPosition {
  const { e, n, index } = interpolate(track, distanceM);
  const a = track.points[index]!;
  const b = track.points[index + 1]!;
  const bearingDeg = ((Math.atan2(b.e - a.e, b.n - a.n) * 180) / Math.PI + 360) % 360;
  return { ...lv95ToWgs84(e, n), bearingDeg };
}

/**
 * Evenly spaced points along a track, always including the first and last. Elevation is
 * sampled at these points, so even spacing makes smoothing behave the same everywhere.
 */
export function resampleTrack(track: Track, spacingM: number): Track {
  if (!(spacingM > 0)) throw new RangeError('spacingM must be positive');
  const count = Math.max(1, Math.round(track.lengthM / spacingM));
  const step = track.lengthM / count;
  const points: TrackPoint[] = [];
  for (let i = 0; i <= count; i++) {
    const distanceM = i === count ? track.lengthM : i * step;
    const { e, n } = interpolate(track, distanceM);
    points.push({ ...lv95ToWgs84(e, n), e, n, distanceM });
  }
  return { points, lengthM: track.lengthM };
}
