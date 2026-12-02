/**
 * A-to-B route planning on the road dataset: A* search over the graph, loading tiles as the
 * search reaches them.
 */
import type { Lv95Point, RoadNetwork, RoadPoint } from './road-network.ts';
import {
  climbBetween,
  climbOf,
  type DirectedEdge,
  endNode,
  type Leg,
  RoadPath,
} from './road-path.ts';
import type { RoadEdge } from './road-tile.ts';

export type RouteGoal = 'shortest' | 'least-climbing';

export interface PlanRouteOptions {
  goal?: RouteGoal;
  /** Stay on paved roads where possible. Default true. */
  preferPaved?: boolean;
  /** Called with the number of tiles loaded while the search runs. */
  onProgress?: (tilesLoaded: number) => void;
  signal?: AbortSignal;
}

/** With 'least-climbing', each metre climbed costs as much as this many metres of road. */
export const CLIMB_COST_M = 25;
/** Tiles fetched at once along the corridor. */
const PARALLEL_LOADS = 8;
/** Half-width of the corridor around the straight line that is loaded before searching. */
const CORRIDOR_M = 6000;
/** When the search leaves the loaded roads, the tiles this far around are loaded together. */
const OUTSIDE_CORRIDOR_M = 4000;
/** The search yields to the page this often, in settled nodes. */
const YIELD_EVERY = 4000;

export class RouteNotFoundError extends Error {}

/** Cost per metre of a road, at least 1 so the straight-line distance never overestimates. */
function lengthFactor(edge: RoadEdge, preferPaved: boolean): number {
  let factor = 1;
  if (preferPaved) {
    if (edge.surface === 'gravel') factor *= 2;
    else if (edge.surface === 'unpaved') factor *= 4;
  }
  if (edge.roadClass === 'footway' || edge.roadClass === 'path') factor *= 1.5;
  return factor;
}

class MinHeap {
  readonly #keys: number[] = [];
  readonly #values: number[] = [];

  get size(): number {
    return this.#keys.length;
  }

  push(key: number, value: number): void {
    const keys = this.#keys;
    const values = this.#values;
    let i = keys.length;
    keys.push(key);
    values.push(value);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent]! <= key) break;
      keys[i] = keys[parent]!;
      values[i] = values[parent]!;
      i = parent;
    }
    keys[i] = key;
    values[i] = value;
  }

  /** Remove the smallest entry and return its value. */
  pop(): number {
    const keys = this.#keys;
    const values = this.#values;
    const top = values[0]!;
    const lastKey = keys.pop()!;
    const lastValue = values.pop()!;
    if (keys.length > 0) {
      let i = 0;
      const n = keys.length;
      for (;;) {
        const left = 2 * i + 1;
        if (left >= n) break;
        const right = left + 1;
        const child = right < n && keys[right]! < keys[left]! ? right : left;
        if (keys[child]! >= lastKey) break;
        keys[i] = keys[child]!;
        values[i] = values[child]!;
        i = child;
      }
      keys[i] = lastKey;
      values[i] = lastValue;
    }
    return top;
  }
}

/** Load every tile in a corridor around the straight line between two points. */
async function loadCorridor(
  network: RoadNetwork,
  from: Lv95Point,
  to: Lv95Point,
  onLoaded: () => void,
): Promise<void> {
  const length = Math.hypot(to.e - from.e, to.n - from.n);
  const steps = Math.max(1, Math.ceil(length / CORRIDOR_M));
  const centres: Lv95Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    centres.push({ e: from.e + t * (to.e - from.e), n: from.n + t * (to.n - from.n) });
  }
  let next = 0;
  const worker = async () => {
    while (next < centres.length) {
      const centre = centres[next++]!;
      await network.loadAround(centre, CORRIDOR_M);
      onLoaded();
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_LOADS }, worker));
}

/**
 * The best route between two points on roads, as a finished path. Throws `RouteNotFoundError`
 * when the roads do not connect.
 */
export async function planRoute(
  network: RoadNetwork,
  from: RoadPoint,
  to: RoadPoint,
  options: PlanRouteOptions = {},
): Promise<RoadPath> {
  const climbCost = (options.goal ?? 'shortest') === 'least-climbing' ? CLIMB_COST_M : 0;
  const preferPaved = options.preferPaved ?? true;
  const signal = options.signal;
  let tiles = 0;
  const progress = () => options.onProgress?.(++tiles);

  const fromPoint = pointOf(from);
  const goalPoint = pointOf(to);
  await loadCorridor(network, fromPoint, goalPoint, progress);
  signal?.throwIfAborted();

  const cost = (d: DirectedEdge, lengthM: number, climbM: number) =>
    lengthM * lengthFactor(d.edge, preferPaved) + climbCost * climbM;

  // Same road, and the target lies ahead in a direction the road may be ridden.
  const sameEdge = from.edge.id === to.edge.id;
  let direct: { cost: number; forward: boolean } | null = null;
  if (sameEdge) {
    const forward = to.alongM >= from.alongM;
    if (forward ? from.edge.forward : from.edge.backward) {
      const length = Math.abs(to.alongM - from.alongM);
      const climb = climbBetween(from.edge, from.alongM, to.alongM);
      direct = { cost: cost({ edge: from.edge, forward }, length, climb), forward };
    }
  }

  // Labels per node: best cost so far and how it was reached.
  const best = new Map<number, number>();
  const via = new Map<number, { edge: RoadEdge; forward: boolean }>();
  const heap = new MinHeap();
  const heuristic = (node: number) => {
    const at = network.nodePosition(node);
    return at ? Math.hypot(at.e - goalPoint.e, at.n - goalPoint.n) : 0;
  };
  const relax = (node: number, g: number, edge: RoadEdge | null, forward: boolean) => {
    if (g >= (best.get(node) ?? Infinity)) return;
    best.set(node, g);
    if (edge) via.set(node, { edge, forward });
    else via.delete(node);
    heap.push(g + heuristic(node), node);
  };

  // Leave the start point towards either end of its road, where allowed.
  const startEdge = from.edge;
  if (startEdge.forward) {
    const climb = climbBetween(startEdge, from.alongM, startEdge.lengthM);
    relax(
      startEdge.v,
      cost({ edge: startEdge, forward: true }, startEdge.lengthM - from.alongM, climb),
      null,
      true,
    );
  }
  if (startEdge.backward) {
    const climb = climbBetween(startEdge, from.alongM, 0);
    relax(startEdge.u, cost({ edge: startEdge, forward: false }, from.alongM, climb), null, false);
  }
  const startFirst = new Map<number, boolean>([
    [startEdge.v, true],
    [startEdge.u, false],
  ]);

  // Reaching the target road from either end, where allowed.
  const targetCost = (node: number): number | null => {
    const edge = to.edge;
    let bestCost: number | null = null;
    if (node === edge.u && edge.forward) {
      bestCost = cost({ edge, forward: true }, to.alongM, climbBetween(edge, 0, to.alongM));
    }
    if (node === edge.v && edge.backward) {
      const back = cost(
        { edge, forward: false },
        edge.lengthM - to.alongM,
        climbBetween(edge, edge.lengthM, to.alongM),
      );
      if (bestCost === null || back < bestCost) bestCost = back;
    }
    return bestCost;
  };

  let bestTotal = direct?.cost ?? Infinity;
  let bestEnd: number | null = null;
  const settled = new Set<number>();
  let count = 0;
  while (heap.size > 0) {
    const node = heap.pop();
    if (settled.has(node)) continue;
    const g = best.get(node)!;
    if (g + heuristic(node) >= bestTotal) break;
    settled.add(node);
    if (++count % YIELD_EVERY === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      signal?.throwIfAborted();
    }
    const finish = targetCost(node);
    if (finish !== null && g + finish < bestTotal) {
      bestTotal = g + finish;
      bestEnd = node;
    }
    if (!network.isNodeComplete(node)) {
      // Off the loaded area: load the neighbourhood at once rather than tile by tile.
      const at = network.nodePosition(node);
      if (at) await network.loadAround(at, OUTSIDE_CORRIDOR_M);
      else await network.loadNode(node);
      progress();
      signal?.throwIfAborted();
    }
    for (const edge of network.edgesAt(node)) {
      for (const forward of [true, false]) {
        if ((forward ? edge.u : edge.v) !== node) continue;
        if (!(forward ? edge.forward : edge.backward)) continue;
        const d = { edge, forward };
        relax(endNode(d), g + cost(d, edge.lengthM, climbOf(d)), edge, forward);
      }
    }
  }

  if (bestEnd === null) {
    if (direct) {
      return new RoadPath(
        [
          {
            edge: from.edge,
            forward: direct.forward,
            startM: direct.forward ? -from.alongM : from.alongM - from.edge.lengthM,
          },
        ],
        Math.abs(to.alongM - from.alongM),
      );
    }
    throw new RouteNotFoundError('These two places are not connected by roads in the dataset');
  }

  // Walk back from the end node to the start edge.
  const middle: DirectedEdge[] = [];
  let node = bestEnd;
  for (;;) {
    const step = via.get(node);
    if (!step) break;
    middle.push(step);
    node = step.forward ? step.edge.u : step.edge.v;
  }
  middle.reverse();
  const firstForward = startFirst.get(node) ?? true;

  const legs: Leg[] = [];
  let at = firstForward ? -from.alongM : from.alongM - startEdge.lengthM;
  legs.push({ edge: startEdge, forward: firstForward, startM: at });
  at += startEdge.lengthM;
  for (const d of middle) {
    legs.push({ ...d, startM: at });
    at += d.edge.lengthM;
  }
  const lastForward = bestEnd === to.edge.u;
  legs.push({ edge: to.edge, forward: lastForward, startM: at });
  const endM = at + (lastForward ? to.alongM : to.edge.lengthM - to.alongM);
  return new RoadPath(legs, endM);
}

function pointOf(p: RoadPoint): Lv95Point {
  const path = new RoadPath([{ edge: p.edge, forward: true, startM: -p.alongM }]);
  const { e, n } = path.positionAt(0);
  return { e, n };
}
