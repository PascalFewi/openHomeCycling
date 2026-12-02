/**
 * Test helpers: build small road networks in the dataset's tile format, served from memory.
 * The encoder mirrors tools/swiss-data/swissdata/tiles.py.
 */
import { lv95ToWgs84 } from './lv95.ts';
import { type Lv95Point, type RoadTileSource, tileOf } from './road-network.ts';
import type { RoadClass, RoadStructure, Surface } from './road-tile.ts';

export interface TestEdge {
  id: number;
  u: number;
  v: number;
  /** Map points from u to v, LV95 metres. At least two. */
  points: Lv95Point[];
  /** Heights at the map points; the profile uses the map points' distances. */
  heights?: number[];
  forward?: boolean;
  backward?: boolean;
  surface?: Surface;
  structure?: RoadStructure;
  roadClass?: RoadClass;
  name?: string | null;
}

const SURFACES: Surface[] = ['unknown', 'paved', 'gravel', 'unpaved'];
const STRUCTURES: RoadStructure[] = ['ground', 'bridge', 'tunnel'];
const CLASSES: RoadClass[] = [
  'other',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living-street',
  'service',
  'track',
  'cycleway',
  'path',
  'footway',
];

function uvarint(value: number, out: number[]): void {
  if (value < 0 || !Number.isInteger(value)) throw new RangeError(`bad varint ${value}`);
  while (value >= 0x80) {
    out.push((value % 128) | 0x80);
    value = Math.floor(value / 128);
  }
  out.push(value);
}

const zigzag = (value: number) => (value >= 0 ? value * 2 : -value * 2 - 1);

export function encodeRoadTile(edges: readonly TestEdge[]): Uint8Array {
  const out: number[] = [...'OHCR'].map((c) => c.charCodeAt(0));
  out.push(1);
  const names = [...new Set(edges.map((e) => e.name ?? null).filter((n) => n !== null))].sort();
  uvarint(names.length, out);
  const encoder = new TextEncoder();
  for (const name of names) {
    const bytes = encoder.encode(name);
    uvarint(bytes.length, out);
    out.push(...bytes);
  }
  const sorted = [...edges].sort((a, b) => a.id - b.id);
  uvarint(sorted.length, out);
  let previousId = 0;
  let previousU = 0;
  let pe = 0;
  let pn = 0;
  for (const edge of sorted) {
    uvarint(edge.id - previousId, out);
    previousId = edge.id;
    uvarint(zigzag(edge.u - previousU), out);
    uvarint(zigzag(edge.v - edge.u), out);
    previousU = edge.u;
    const flags =
      Number(edge.forward ?? true) |
      (Number(edge.backward ?? true) << 1) |
      (SURFACES.indexOf(edge.surface ?? 'paved') << 2) |
      (STRUCTURES.indexOf(edge.structure ?? 'ground') << 4) |
      (CLASSES.indexOf(edge.roadClass ?? 'residential') << 6);
    uvarint(flags, out);
    uvarint(edge.name ? names.indexOf(edge.name) + 1 : 0, out);
    uvarint(edge.points.length, out);
    for (const p of edge.points) {
      const e = Math.round(p.e * 10);
      const n = Math.round(p.n * 10);
      uvarint(zigzag(e - pe), out);
      uvarint(zigzag(n - pn), out);
      pe = e;
      pn = n;
    }
    const heights = edge.heights ?? edge.points.map(() => 500);
    uvarint(edge.points.length, out);
    let walked = 0;
    let previousD = 0;
    let previousZ = 0;
    for (const [i, p] of edge.points.entries()) {
      if (i > 0) walked += Math.hypot(p.e - edge.points[i - 1]!.e, p.n - edge.points[i - 1]!.n);
      const d = Math.round(walked * 10);
      const z = Math.round(heights[i]! * 100);
      uvarint(d - previousD, out);
      uvarint(zigzag(z - previousZ), out);
      previousD = d;
      previousZ = z;
    }
  }
  return new Uint8Array(out);
}

/** Tiles cut from a list of edges the way the pipeline cuts them, served from memory. */
export class MemoryRoadSource implements RoadTileSource {
  readonly zoom: number;
  readonly requested: string[] = [];
  readonly #tiles = new Map<string, Uint8Array>();

  constructor(edges: readonly TestEdge[], zoom = 12) {
    this.zoom = zoom;
    const byTile = new Map<string, TestEdge[]>();
    for (const edge of edges) {
      const ends = [edge.points[0]!, edge.points.at(-1)!];
      const keys = new Set(
        ends.map((p) => {
          const { lat, lon } = lv95ToWgs84(p.e, p.n);
          const { x, y } = tileOf(lat, lon, zoom);
          return `${x}/${y}`;
        }),
      );
      for (const key of keys) {
        let list = byTile.get(key);
        if (!list) byTile.set(key, (list = []));
        list.push(edge);
      }
    }
    for (const [key, list] of byTile) this.#tiles.set(key, encodeRoadTile(list));
  }

  get tileCount(): number {
    return this.#tiles.size;
  }

  getTile(x: number, y: number): Promise<Uint8Array | null> {
    this.requested.push(`${x}/${y}`);
    return Promise.resolve(this.#tiles.get(`${x}/${y}`) ?? null);
  }
}

/**
 * A grid of streets: `size` × `size` junctions, `spacingM` apart, starting at `origin`. Node id
 * is `row * size + column`. Streets running east are named "Row r", those running north
 * "Column c". Heights rise northwards by `gradeNorth`.
 */
export function gridEdges(
  origin: Lv95Point,
  size: number,
  spacingM: number,
  gradeNorth = 0,
): TestEdge[] {
  const at = (row: number, column: number): Lv95Point => ({
    e: origin.e + column * spacingM,
    n: origin.n + row * spacingM,
  });
  const height = (p: Lv95Point) => 500 + (p.n - origin.n) * gradeNorth;
  const edges: TestEdge[] = [];
  let id = 0;
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const node = row * size + column;
      if (column + 1 < size) {
        const points = [at(row, column), at(row, column + 1)];
        edges.push({
          id: id++,
          u: node,
          v: node + 1,
          points,
          heights: points.map(height),
          name: `Row ${row}`,
        });
      }
      if (row + 1 < size) {
        const points = [at(row, column), at(row + 1, column)];
        edges.push({
          id: id++,
          u: node,
          v: node + size,
          points,
          heights: points.map(height),
          name: `Column ${column}`,
        });
      }
    }
  }
  return edges;
}
