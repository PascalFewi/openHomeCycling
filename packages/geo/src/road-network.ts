/**
 * The part of the road dataset loaded so far, as a graph: which roads meet at each node.
 *
 * Tiles are loaded on demand from a `RoadTileSource`. Because every edge is stored in the tile
 * of both its nodes (docs/DATASET.md), loading the tile that contains a node is enough to know
 * every road leaving it.
 */
import { lv95ToWgs84 } from './lv95.ts';
import { decodeRoadTile, type RoadEdge } from './road-tile.ts';

/** Where tiles come from: an archive over HTTP in the app, a map of tiles in tests. */
export interface RoadTileSource {
  /** The one zoom level the dataset's tiles are cut at. */
  readonly zoom: number;
  /** The uncompressed tile, or null where the dataset has no roads. */
  getTile(x: number, y: number): Promise<Uint8Array | null>;
}

export interface Lv95Point {
  e: number;
  n: number;
}

/** A point on a road: which edge, how far along it from its start node, and how far away. */
export interface RoadPoint {
  edge: RoadEdge;
  /** Distance along the edge from `u`, in metres of road length. */
  alongM: number;
  /** Straight-line distance from the point that was searched for. */
  offsetM: number;
}

/** Web Mercator tile containing a WGS84 position. */
export function tileOf(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const scale = 2 ** zoom;
  const x = Math.floor(((lon + 180) / 360) * scale);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale);
  return { x, y };
}

/**
 * The approximate LV95 to WGS84 formula is accurate to about a metre, so a node within a few
 * metres of a tile border might be in the neighbouring tile. Positions are checked this far
 * around in every direction.
 */
const TILE_BORDER_SLACK_M = 5;

export class RoadNetwork {
  readonly #source: RoadTileSource;
  readonly #edges = new Map<number, RoadEdge>();
  readonly #atNode = new Map<number, RoadEdge[]>();
  readonly #tiles = new Map<string, Promise<void>>();
  readonly #tileEdges = new Map<string, RoadEdge[]>();

  constructor(source: RoadTileSource) {
    this.#source = source;
  }

  get zoom(): number {
    return this.#source.zoom;
  }

  /** Every edge loaded so far. */
  get edges(): IterableIterator<RoadEdge> {
    return this.#edges.values();
  }

  edge(id: number): RoadEdge | undefined {
    return this.#edges.get(id);
  }

  /** Loaded edges that start or end at a node. Complete once the node's tile is loaded. */
  edgesAt(node: number): readonly RoadEdge[] {
    return this.#atNode.get(node) ?? [];
  }

  /** Position of a node, if any edge touching it is loaded. */
  nodePosition(node: number): Lv95Point | undefined {
    const edge = this.#atNode.get(node)?.[0];
    if (!edge) return undefined;
    const i = edge.u === node ? 0 : edge.points.length - 2;
    return { e: edge.points[i]!, n: edge.points[i + 1]! };
  }

  /** Whether the tiles around a point are loaded. */
  isLoadedAround(point: Lv95Point, radiusM = TILE_BORDER_SLACK_M): boolean {
    return this.#tilesAround(point, radiusM).every((key) => this.#tileEdges.has(key));
  }

  /** Load the tiles covering a square of `radiusM` around a point. */
  async loadAround(point: Lv95Point, radiusM = TILE_BORDER_SLACK_M): Promise<void> {
    await Promise.all(
      this.#tilesAround(point, radiusM).map((key) => {
        const [x, y] = key.split('/').map(Number) as [number, number];
        return this.#load(x, y);
      }),
    );
  }

  /** Load the tiles needed to know every road leaving a node whose position is known. */
  async loadNode(node: number): Promise<void> {
    const at = this.nodePosition(node);
    if (at) await this.loadAround(at);
  }

  /** Whether every road leaving a node is known. */
  isNodeComplete(node: number): boolean {
    const at = this.nodePosition(node);
    return at !== undefined && this.isLoadedAround(at);
  }

  /** The nearest point on any loaded road within `maxM`, or null. */
  nearest(point: Lv95Point, maxM: number, accept: (edge: RoadEdge) => boolean = () => true) {
    let best: RoadPoint | null = null;
    for (const key of this.#tilesAround(point, maxM)) {
      for (const edge of this.#tileEdges.get(key) ?? []) {
        if (!accept(edge)) continue;
        const hit = closestOnEdge(edge, point);
        if (hit.offsetM <= maxM && (!best || hit.offsetM < best.offsetM)) best = hit;
      }
    }
    return best;
  }

  #tilesAround(point: Lv95Point, radiusM: number): string[] {
    const keys = new Set<string>();
    for (const de of [-radiusM, radiusM]) {
      for (const dn of [-radiusM, radiusM]) {
        const { lat, lon } = lv95ToWgs84(point.e + de, point.n + dn);
        const { x, y } = tileOf(lat, lon, this.zoom);
        keys.add(`${x}/${y}`);
      }
    }
    // Corners can skip a tile in the middle when the square spans three tiles.
    const xs = [...keys].map((k) => Number(k.split('/')[0]));
    const ys = [...keys].map((k) => Number(k.split('/')[1]));
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
      for (let y = Math.min(...ys); y <= Math.max(...ys); y++) keys.add(`${x}/${y}`);
    }
    return [...keys];
  }

  #load(x: number, y: number): Promise<void> {
    const key = `${x}/${y}`;
    let loading = this.#tiles.get(key);
    if (!loading) {
      loading = this.#source.getTile(x, y).then(
        (bytes) => this.#add(key, bytes ? decodeRoadTile(bytes) : []),
        (error: unknown) => {
          this.#tiles.delete(key); // try again next time
          throw error;
        },
      );
      this.#tiles.set(key, loading);
    }
    return loading;
  }

  #add(key: string, edges: RoadEdge[]): void {
    const kept: RoadEdge[] = [];
    for (const edge of edges) {
      const known = this.#edges.get(edge.id);
      if (known) {
        kept.push(known); // the same edge from the neighbouring tile
        continue;
      }
      this.#edges.set(edge.id, edge);
      kept.push(edge);
      for (const node of edge.u === edge.v ? [edge.u] : [edge.u, edge.v]) {
        let list = this.#atNode.get(node);
        if (!list) this.#atNode.set(node, (list = []));
        list.push(edge);
      }
    }
    this.#tileEdges.set(key, kept);
  }
}

/** Closest point of an edge's line to `point`, with the distance along the edge scaled to its length. */
export function closestOnEdge(edge: RoadEdge, point: Lv95Point): RoadPoint {
  const p = edge.points;
  let bestOffset = Infinity;
  let bestAlong = 0;
  let walked = 0;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ae = p[i]!;
    const an = p[i + 1]!;
    const de = p[i + 2]! - ae;
    const dn = p[i + 3]! - an;
    const len2 = de * de + dn * dn;
    const t =
      len2 > 0 ? Math.max(0, Math.min(1, ((point.e - ae) * de + (point.n - an) * dn) / len2)) : 0;
    const offset = Math.hypot(ae + t * de - point.e, an + t * dn - point.n);
    const len = Math.sqrt(len2);
    if (offset < bestOffset) {
      bestOffset = offset;
      bestAlong = walked + t * len;
    }
    walked += len;
  }
  const scale = walked > 0 ? edge.lengthM / walked : 0;
  return { edge, alongM: bestAlong * scale, offsetM: bestOffset };
}
