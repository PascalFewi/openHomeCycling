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
import type { Messages } from '../i18n/index.tsx';

/** Where a free ride starts: a point on a road and which way along it. */
export interface FreeRideStart {
  point: RoadPoint;
  forward: boolean;
  /** For example "Klausenstrasse, Linthal". */
  label: string;
}

/** Places to start from without clicking the map. Their names are in the messages. */
export const PLACES: readonly {
  id: keyof Messages['map']['placeNames'];
  lat: number;
  lon: number;
}[] = [
  { id: 'zurich', lat: 47.36703, lon: 8.54542 },
  { id: 'bern', lat: 46.94701, lon: 7.44401 },
  { id: 'lausanne', lat: 46.50686, lon: 6.62668 },
  { id: 'luzern', lat: 47.05231, lon: 8.30916 },
  { id: 'linthal', lat: 46.91983, lon: 8.99706 },
  { id: 'urnerboden', lat: 46.88809, lon: 8.90178 },
  { id: 'gletsch', lat: 46.56253, lon: 8.36123 },
  { id: 'andermatt', lat: 46.63469, lon: 8.59406 },
  { id: 'lugano', lat: 46.00463, lon: 8.95197 },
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
export function roadName(edge: Pick<RoadEdge, 'name' | 'roadClass'>, t: Messages): string {
  const { roads } = t.map;
  if (edge.name) return edge.name;
  switch (edge.roadClass) {
    case 'track':
      return roads.track;
    case 'path':
    case 'footway':
      return roads.path;
    case 'cycleway':
      return roads.cycleway;
    case 'service':
      return roads.service;
    default:
      return roads.unnamed;
  }
}

/** The compass direction of a bearing in degrees. */
export function compass(bearingDeg: number, t: Messages): string {
  return t.map.compass[Math.round((((bearingDeg % 360) + 360) % 360) / 45) % 8]!;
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
