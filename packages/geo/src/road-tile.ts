/**
 * Decoder for one tile of the road dataset. The format is specified in docs/DATASET.md and
 * written by tools/swiss-data/swissdata/tiles.py.
 */

export const ROAD_TILE_VERSION = 1;

export type Surface = 'unknown' | 'paved' | 'gravel' | 'unpaved';
export type RoadStructure = 'ground' | 'bridge' | 'tunnel';
export type RoadClass =
  | 'other'
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'unclassified'
  | 'residential'
  | 'living-street'
  | 'service'
  | 'track'
  | 'cycleway'
  | 'path'
  | 'footway';

const SURFACES: readonly Surface[] = ['unknown', 'paved', 'gravel', 'unpaved'];
const STRUCTURES: readonly RoadStructure[] = ['ground', 'bridge', 'tunnel', 'ground'];
const ROAD_CLASSES: readonly RoadClass[] = [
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

/** A road between two nodes. Coordinates are LV95 metres; heights are metres. */
export interface RoadEdge {
  readonly id: number;
  /** Start node. */
  readonly u: number;
  /** End node. */
  readonly v: number;
  /** May be ridden from u to v. */
  readonly forward: boolean;
  /** May be ridden from v to u. */
  readonly backward: boolean;
  readonly surface: Surface;
  readonly structure: RoadStructure;
  readonly roadClass: RoadClass;
  readonly name: string | null;
  /** Map points from u to v: east and north, interleaved. */
  readonly points: Float64Array;
  /** Distance from u of each profile point, from 0 to `lengthM`. */
  readonly profileD: Float64Array;
  /** Height of each profile point. */
  readonly profileZ: Float64Array;
  /** Length along the road. */
  readonly lengthM: number;
}

export class RoadTileError extends Error {}

class Reader {
  #offset = 0;
  readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  get done(): boolean {
    return this.#offset >= this.bytes.length;
  }

  byte(): number {
    if (this.#offset >= this.bytes.length) throw new RoadTileError('Road tile ends early');
    return this.bytes[this.#offset++]!;
  }

  /** Unsigned LEB128. Values stay below 2^53, so plain arithmetic is exact. */
  uvarint(): number {
    let value = 0;
    let scale = 1;
    for (let i = 0; i < 8; i++) {
      const b = this.byte();
      value += (b & 0x7f) * scale;
      if (b < 0x80) return value;
      scale *= 128;
    }
    throw new RoadTileError('Varint too long in road tile');
  }

  svarint(): number {
    const z = this.uvarint();
    return z % 2 === 0 ? z / 2 : -(z + 1) / 2;
  }

  bytesOf(length: number): Uint8Array {
    if (this.#offset + length > this.bytes.length) throw new RoadTileError('Road tile ends early');
    const out = this.bytes.subarray(this.#offset, this.#offset + length);
    this.#offset += length;
    return out;
  }
}

const decoder = new TextDecoder();

/** Decode an uncompressed road tile into its edges. */
export function decodeRoadTile(bytes: Uint8Array): RoadEdge[] {
  const r = new Reader(bytes);
  const magic = String.fromCharCode(r.byte(), r.byte(), r.byte(), r.byte());
  if (magic !== 'OHCR') throw new RoadTileError('Not a road tile');
  const version = r.byte();
  if (version !== ROAD_TILE_VERSION) {
    throw new RoadTileError(`Road tile version ${version} is not supported; update the app`);
  }

  const names: string[] = [];
  const nameCount = r.uvarint();
  for (let i = 0; i < nameCount; i++) names.push(decoder.decode(r.bytesOf(r.uvarint())));

  const edgeCount = r.uvarint();
  const edges: RoadEdge[] = [];
  let id = 0;
  let previousU = 0;
  let e = 0;
  let n = 0;
  for (let k = 0; k < edgeCount; k++) {
    id += r.uvarint();
    const u = previousU + r.svarint();
    const v = u + r.svarint();
    previousU = u;
    const flags = r.uvarint();
    const nameIndex = r.uvarint();
    if (nameIndex > names.length) throw new RoadTileError('Road name index out of range');

    const pointCount = r.uvarint();
    if (pointCount < 2) throw new RoadTileError('An edge needs at least two map points');
    const points = new Float64Array(pointCount * 2);
    for (let i = 0; i < pointCount; i++) {
      e += r.svarint();
      n += r.svarint();
      points[2 * i] = e / 10;
      points[2 * i + 1] = n / 10;
    }

    const profileCount = r.uvarint();
    if (profileCount < 2) throw new RoadTileError('An edge needs at least two profile points');
    const profileD = new Float64Array(profileCount);
    const profileZ = new Float64Array(profileCount);
    let d = 0;
    let z = 0;
    for (let i = 0; i < profileCount; i++) {
      d += r.uvarint();
      z += r.svarint();
      profileD[i] = d / 10;
      profileZ[i] = z / 100;
    }

    edges.push({
      id,
      u,
      v,
      forward: (flags & 1) !== 0,
      backward: (flags & 2) !== 0,
      surface: SURFACES[(flags >> 2) & 3]!,
      structure: STRUCTURES[(flags >> 4) & 3]!,
      roadClass: ROAD_CLASSES[(flags >> 6) & 15] ?? 'other',
      name: nameIndex === 0 ? null : names[nameIndex - 1]!,
      points,
      profileD,
      profileZ,
      lengthM: profileD[profileCount - 1]!,
    });
  }
  if (!r.done) throw new RoadTileError('Unexpected data after the last edge');
  return edges;
}
