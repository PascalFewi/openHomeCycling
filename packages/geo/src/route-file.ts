import { buildProfile, type ProfileOptions, totalAscent } from './elevation.ts';
import { createTrack, type Track } from './track.ts';

/**
 * A route with heights, as stored in the app's bundled route files and in its local storage.
 * Points are evenly spaced; each is [latitude, longitude, elevation in metres].
 */
export interface RouteFile {
  version: 1;
  id: string;
  name: string;
  description?: string;
  /** Credit lines for the data, shown wherever the route is shown. */
  attribution: string[];
  spacingM: number;
  points: [number, number, number][];
}

/** A route ready to ride: the track for the map and the smoothed profile for the engine. */
export interface PreparedRoute {
  id: string;
  name: string;
  description?: string;
  attribution: string[];
  track: Track;
  profile: { distanceM: number; elevationM: number }[];
  lengthM: number;
  ascentM: number;
}

export function prepareRoute(file: RouteFile, options?: ProfileOptions): PreparedRoute {
  if (file.version !== 1) throw new Error(`Unsupported route file version ${String(file.version)}`);
  if (!Array.isArray(file.points) || file.points.length < 2) {
    throw new Error('A route file needs at least two points');
  }
  const track = createTrack(file.points.map(([lat, lon]) => ({ lat, lon })));
  // createTrack drops repeated points, so match heights to the points it kept by distance.
  const heights = alignHeights(file, track);
  const profile = buildProfile(
    track.points.map((p) => p.distanceM),
    heights,
    options,
  );
  return {
    id: file.id,
    name: file.name,
    description: file.description,
    attribution: file.attribution,
    track,
    profile,
    lengthM: track.lengthM,
    ascentM: totalAscent(profile.map((p) => p.elevationM)),
  };
}

function alignHeights(file: RouteFile, track: Track): number[] {
  if (track.points.length === file.points.length) return file.points.map((p) => p[2]);
  const heights: number[] = [];
  let source = 0;
  for (const point of track.points) {
    while (
      source < file.points.length - 1 &&
      (file.points[source]![0] !== point.lat || file.points[source]![1] !== point.lon)
    ) {
      source++;
    }
    heights.push(file.points[source]![2]);
  }
  return heights;
}
