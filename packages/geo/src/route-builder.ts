import { isInSwitzerland, type LatLon } from './lv95.ts';
import type { RouteFile } from './route-file.ts';
import { fetchStructures, findStructureSpans, interpolateSpans } from './structures.ts';
import { type ElevationCache, fetchElevations } from './swisstopo.ts';
import { createTrack, resampleTrack } from './track.ts';

export interface RouteInput {
  id: string;
  name: string;
  description?: string;
  /** Credit lines for where the route geometry came from. */
  attribution: string[];
  coordinates: readonly LatLon[];
}

export interface BuildRouteOptions {
  /** Distance between height samples. Default 10 m. */
  spacingM?: number;
  fetch?: typeof globalThis.fetch;
  cache?: ElevationCache;
  signal?: AbortSignal;
  onProgress?: (step: 'heights' | 'structures', done: number) => void;
}

export interface BuiltRoute {
  file: RouteFile;
  /** Number of bridges and tunnels whose heights were corrected. */
  correctedStructures: number;
  /** Set when bridges and tunnels could not be looked up; heights are uncorrected there. */
  structureWarning?: string;
}

export class RouteOutsideSwitzerlandError extends Error {
  constructor() {
    super('This route is outside Switzerland. Only Swiss routes are supported.');
    this.name = 'RouteOutsideSwitzerlandError';
  }
}

const ELEVATION_ATTRIBUTION = 'Elevation © swisstopo (swissALTI3D)';
const STRUCTURE_ATTRIBUTION = 'Bridges and tunnels © OpenStreetMap contributors, ODbL';

/**
 * Turn a line of coordinates into a ridable route: resample it evenly, fetch heights from
 * swisstopo, and correct heights over bridges and tunnels from OpenStreetMap.
 *
 * The bridge and tunnel step is best-effort. If OpenStreetMap cannot be reached the route is
 * still built, with a warning, because a route with a few rough spots beats no route.
 */
export async function buildRoute(
  input: RouteInput,
  options: BuildRouteOptions = {},
): Promise<BuiltRoute> {
  const spacingM = options.spacingM ?? 10;
  const track = resampleTrack(createTrack(input.coordinates), spacingM);

  const inside = track.points.filter((p) => isInSwitzerland(p)).length;
  if (inside < track.points.length * 0.95) throw new RouteOutsideSwitzerlandError();

  const heights = await fetchElevations(track.points, {
    fetch: options.fetch,
    cache: options.cache,
    signal: options.signal,
    onProgress: (done) => options.onProgress?.('heights', done),
  });

  let corrected = heights;
  let correctedStructures = 0;
  let structureWarning: string | undefined;
  try {
    const structures = await fetchStructures(track, {
      fetch: options.fetch,
      signal: options.signal,
    });
    const spans = findStructureSpans(track, structures);
    corrected = interpolateSpans(
      track.points.map((p) => p.distanceM),
      heights,
      spans,
    );
    correctedStructures = spans.length;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    structureWarning =
      'Bridges and tunnels could not be looked up, so the gradient may jump where the route ' +
      'crosses one.';
  }
  options.onProgress?.('structures', 1);

  return {
    file: {
      version: 1,
      id: input.id,
      name: input.name,
      description: input.description,
      attribution: [
        ...input.attribution,
        ELEVATION_ATTRIBUTION,
        ...(structureWarning ? [] : [STRUCTURE_ATTRIBUTION]),
      ],
      spacingM,
      points: track.points.map((p, i) => [
        round(p.lat, 6),
        round(p.lon, 6),
        round(corrected[i]!, 1),
      ]),
    },
    correctedStructures,
    structureWarning,
  };
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
