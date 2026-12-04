/**
 * Free riding: a path through the road network that grows ahead of the rider.
 *
 * The path is always planned some distance ahead. At each junction it goes straight on unless
 * the rider picks another road, which they can do until they are close to the junction.
 */
import type { RoadNetwork, RoadPoint } from './road-network.ts';
import { type DirectedEdge, endNode, RoadPath } from './road-path.ts';
import type { RoadClass, Surface } from './road-tile.ts';

/** One road leaving a junction. */
export interface TurnOption extends DirectedEdge {
  /** Signed angle from the direction of arrival: negative to the left, positive to the right. */
  turnDeg: number;
  name: string | null;
  roadClass: RoadClass;
  surface: Surface;
  /** Going back the way the rider came. Only offered at dead ends. */
  uTurn: boolean;
}

export interface Junction {
  /** Path distance of the junction. */
  atM: number;
  /** Index of the leg that ends at the junction. */
  legIndex: number;
  options: TurnOption[];
  /** The option the path takes now. */
  selected: TurnOption;
}

/** How far ahead the path is planned. Enough to see the profile and load tiles in time. */
export const PLAN_AHEAD_M = 2000;
/**
 * Closer than this to a junction, its choice is fixed and the rider decides the one after it.
 * Short, so that of two junctions in quick succession the second can still be decided.
 */
export const LOCK_BEFORE_M = 5;
/** A road with the same name counts as straight on if it turns less than this. */
const SAME_NAME_MAX_TURN_DEG = 60;
/** How far into a road its direction is measured, so a kink at the junction does not decide it. */
const BEARING_REACH_M = 15;

const CLASS_RANK: Record<RoadClass, number> = {
  primary: 0,
  secondary: 1,
  tertiary: 2,
  unclassified: 3,
  residential: 4,
  cycleway: 4,
  'living-street': 5,
  service: 6,
  track: 7,
  path: 8,
  footway: 9,
  other: 10,
};

/**
 * Bearing in degrees clockwise from north in which a directed edge leaves its start node
 * (`start`) or arrives at its end node (`end`).
 */
function bearing(d: DirectedEdge, at: 'start' | 'end'): number {
  const p = d.edge.points;
  const count = p.length / 2;
  // k-th point in the direction of travel.
  const e = (k: number) => p[2 * (d.forward ? k : count - 1 - k)]!;
  const n = (k: number) => p[2 * (d.forward ? k : count - 1 - k) + 1]!;
  let from: number;
  let to: number;
  if (at === 'start') {
    from = 0;
    to = 1;
    while (to < count - 1 && Math.hypot(e(to) - e(0), n(to) - n(0)) < BEARING_REACH_M) to++;
  } else {
    to = count - 1;
    from = count - 2;
    while (from > 0 && Math.hypot(e(to) - e(from), n(to) - n(from)) < BEARING_REACH_M) from--;
  }
  return (Math.atan2(e(to) - e(from), n(to) - n(from)) * 180) / Math.PI;
}

function signedTurn(fromDeg: number, toDeg: number): number {
  return ((((toDeg - fromDeg + 180) % 360) + 360) % 360) - 180;
}

/** The roads a rider arriving along `arriving` can take at its end, from left to right. */
export function turnOptions(network: RoadNetwork, arriving: DirectedEdge): TurnOption[] {
  const at = endNode(arriving);
  const heading = bearing(arriving, 'end');
  const options: TurnOption[] = [];
  let uTurn: TurnOption | null = null;
  for (const edge of network.edgesAt(at)) {
    for (const forward of [true, false]) {
      if ((forward ? edge.u : edge.v) !== at) continue;
      if (!(forward ? edge.forward : edge.backward)) continue;
      const option: TurnOption = {
        edge,
        forward,
        turnDeg: signedTurn(heading, bearing({ edge, forward }, 'start')),
        name: edge.name,
        roadClass: edge.roadClass,
        surface: edge.surface,
        uTurn: false,
      };
      if (edge.id === arriving.edge.id && forward !== arriving.forward && edge.u !== edge.v) {
        uTurn = { ...option, uTurn: true };
      } else {
        options.push(option);
      }
    }
  }
  if (options.length > 0) return options.sort((a, b) => a.turnDeg - b.turnDeg);
  // A dead end, or the edge of the dataset: turn round, even on a one-way street.
  return [
    uTurn ?? {
      edge: arriving.edge,
      forward: !arriving.forward,
      turnDeg: 180,
      name: arriving.edge.name,
      roadClass: arriving.edge.roadClass,
      surface: arriving.edge.surface,
      uTurn: true,
    },
  ];
}

/**
 * Straight on: the road with the same name if it does not turn sharply, otherwise the road
 * that turns least, preferring bigger roads when two turn about the same.
 */
export function straightOn(arriving: DirectedEdge, options: readonly TurnOption[]): TurnOption {
  const name = arriving.edge.name;
  const sameName = options.filter(
    (o) => name !== null && o.name === name && Math.abs(o.turnDeg) <= SAME_NAME_MAX_TURN_DEG,
  );
  const pool = sameName.length > 0 ? sameName : options;
  const score = (o: TurnOption) => Math.abs(o.turnDeg) + 10 * CLASS_RANK[o.roadClass];
  return pool.reduce((best, o) => (score(o) < score(best) ? o : best));
}

export interface PlanResult {
  /** Path distance planned so far. */
  plannedM: number;
  /** A node whose roads are not loaded yet; load it and plan again. */
  needsNode: number | null;
}

export class FreeRide extends RoadPath {
  readonly #network: RoadNetwork;
  /** The rider's pick for the junction at the end of a leg, by leg index. */
  readonly #picks = new Map<number, TurnOption>();

  /**
   * Start at a point on a road, heading towards its end node (`forward`) or its start node.
   * The direction is turned round if the road may not be ridden that way.
   */
  constructor(network: RoadNetwork, start: RoadPoint, forward: boolean) {
    const { edge } = start;
    const dir = (forward ? edge.forward : edge.backward) ? forward : !forward;
    const fromStart = dir ? start.alongM : edge.lengthM - start.alongM;
    super([{ edge, forward: dir, startM: -fromStart }]);
    this.#network = network;
  }

  /** Extend the path with straight-on choices (or the rider's picks) to `toM`. */
  plan(toM: number): PlanResult {
    while (this.plannedM < toM) {
      const index = this.legList.length - 1;
      const last = this.legList[index]!;
      const node = endNode(last);
      if (!this.#network.isNodeComplete(node)) return { plannedM: this.plannedM, needsNode: node };
      const options = turnOptions(this.#network, last);
      const pick = this.#picks.get(index);
      const next =
        (pick && options.find((o) => o.edge.id === pick.edge.id && o.forward === pick.forward)) ??
        straightOn(last, options);
      this.legList.push({ edge: next.edge, forward: next.forward, startM: this.plannedM });
    }
    return { plannedM: this.plannedM, needsNode: null };
  }

  /**
   * The next junction the rider can still decide: the first one ahead that is not too close and
   * has more than one way on. A dead end counts too, so the rider sees it coming. Places where
   * only the name or the surface changes are passed over. Null if there is none on the road
   * planned so far.
   */
  nextJunction(distanceM: number): Junction | null {
    for (let legIndex = this.legIndexAt(distanceM); ; legIndex++) {
      const leg = this.legList[legIndex]!;
      const next = this.legList[legIndex + 1];
      if (!next) return null;
      const atM = leg.startM + leg.edge.lengthM;
      if (atM - distanceM < LOCK_BEFORE_M) continue;
      const options = turnOptions(this.#network, leg);
      const selected =
        options.find((o) => o.edge.id === next.edge.id && o.forward === next.forward) ??
        options[0]!;
      if (options.length > 1 || selected.uTurn) return { atM, legIndex, options, selected };
    }
  }

  /**
   * Take another road at the next junction; plan again afterwards. Returns false if the option
   * is not one of that junction's, because its own junction has become too close to change.
   */
  choose(distanceM: number, option: TurnOption): boolean {
    const junction = this.nextJunction(distanceM);
    if (
      !junction?.options.some((o) => o.edge.id === option.edge.id && o.forward === option.forward)
    )
      return false;
    this.#picks.set(junction.legIndex, option);
    for (const index of [...this.#picks.keys()]) {
      if (index > junction.legIndex) this.#picks.delete(index);
    }
    this.legList.length = junction.legIndex + 1;
    return true;
  }
}
