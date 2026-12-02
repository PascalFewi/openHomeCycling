import {
  FreeRide,
  lv95ToWgs84,
  PLAN_AHEAD_M,
  type RoadEdge,
  type RoadClass,
  type RoadNetwork,
  RoadPath,
  type RoadPoint,
  type RouteFile,
  wgs84ToLv95,
} from '@ohc/geo';

/** Where a free ride starts: a point on a road and which way along it. */
export interface FreeRideStart {
  point: RoadPoint;
  forward: boolean;
  /** For example "Klausenstrasse, Linthal". */
  label: string;
}

/** Places to start from without clicking the map. */
export const PLACES: readonly { name: string; lat: number; lon: number }[] = [
  { name: 'Zürich, Bellevue', lat: 47.36703, lon: 8.54542 },
  { name: 'Bern, Bundesplatz', lat: 46.94701, lon: 7.44401 },
  { name: 'Lausanne, Ouchy', lat: 46.50686, lon: 6.62668 },
  { name: 'Luzern, Schwanenplatz', lat: 47.05231, lon: 8.30916 },
  { name: 'Linthal, foot of the Klausenpass', lat: 46.91983, lon: 8.99706 },
  { name: 'Urnerboden, on the Klausenpass', lat: 46.88809, lon: 8.90178 },
  { name: 'Gletsch, foot of the Furka', lat: 46.56253, lon: 8.36123 },
  { name: 'Andermatt', lat: 46.63469, lon: 8.59406 },
  { name: 'Lugano, Piazza della Riforma', lat: 46.00463, lon: 8.95197 },
];

/** How far from a click a road is looked for. */
const SNAP_M = 300;

/** Through roads, preferred when starting from a named place. */
const THROUGH_ROADS = new Set<RoadClass>([
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
]);
/** How far from a place a through road is looked for before any road will do. */
const PLACE_SNAP_M = 200;

/**
 * The nearest road to a position, loading the roads around it first. For a named place
 * (`preferThroughRoad`), the nearest through road nearby wins over a closer access road.
 */
export async function snapToRoad(
  network: RoadNetwork,
  lat: number,
  lon: number,
  preferThroughRoad = false,
): Promise<RoadPoint | null> {
  const point = wgs84ToLv95(lat, lon);
  await network.loadAround(point, SNAP_M);
  if (preferThroughRoad) {
    const through = network.nearest(point, PLACE_SNAP_M, (e) => THROUGH_ROADS.has(e.roadClass));
    if (through) return through;
  }
  return network.nearest(point, SNAP_M);
}

/** A road's name, or what kind of road it is. */
export function roadName(edge: Pick<RoadEdge, 'name' | 'roadClass'>): string {
  if (edge.name) return edge.name;
  switch (edge.roadClass) {
    case 'track':
      return 'a farm track';
    case 'path':
    case 'footway':
      return 'a path';
    case 'cycleway':
      return 'a cycle path';
    case 'service':
      return 'an access road';
    default:
      return 'an unnamed road';
  }
}

const COMPASS = [
  'north',
  'north-east',
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
];

/** The compass direction of a bearing in degrees. */
export function compass(bearingDeg: number): string {
  return COMPASS[Math.round((((bearingDeg % 360) + 360) % 360) / 45) % 8]!;
}

/** Bearing of travel at a road point, riding towards the edge's end node or its start node. */
export function headingAt(point: RoadPoint, forward: boolean): number {
  const startM = forward ? -point.alongM : point.alongM - point.edge.lengthM;
  return new RoadPath([{ edge: point.edge, forward, startM }]).positionAt(0).bearingDeg;
}

/** Set up a free ride from a start, with the road ahead loaded and planned. */
export async function prepareFreeRide(
  network: RoadNetwork,
  start: FreeRideStart,
): Promise<FreeRide> {
  const ride = new FreeRide(network, start.point, start.forward);
  await planAhead(network, ride, PLAN_AHEAD_M);
  return ride;
}

/**
 * Plan a free ride to `toM`, loading tiles as needed. Beyond the dataset a tile is empty, so
 * the road there is a dead end and the path turns round.
 */
export async function planAhead(network: RoadNetwork, ride: FreeRide, toM: number): Promise<void> {
  for (;;) {
    const { needsNode } = ride.plan(toM);
    if (needsNode === null) return;
    await network.loadNode(needsNode);
    if (!network.isNodeComplete(needsNode)) return; // cannot happen: the node's road is loaded
  }
}

/** A planned route as a route file: a point every 10 m with the dataset's heights. */
export function routeFileFromPath(
  path: RoadPath,
  name: string,
  attribution: readonly string[],
): RouteFile {
  const spacingM = 10;
  const lengthM = path.plannedM;
  const count = Math.max(1, Math.round(lengthM / spacingM));
  const points: [number, number, number][] = [];
  for (let i = 0; i <= count; i++) {
    const d = (i / count) * lengthM;
    const { e, n } = path.positionAt(d);
    const { lat, lon } = lv95ToWgs84(e, n);
    points.push([round(lat, 6), round(lon, 6), round(path.heightAt(d), 1)]);
  }
  return {
    version: 1,
    id: `planned-${crypto.randomUUID()}`,
    name,
    attribution: [...attribution],
    spacingM: lengthM / count,
    points,
  };
}

function round(value: number, digits: number): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}
