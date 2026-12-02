/**
 * Time the route planner on a built dataset, reading the archive from disk.
 *
 *   node tools/swiss-data/bench-route.ts out/switzerland/roads-switzerland.pmtiles
 *
 * Plans a few long routes across the country and prints length, climbing, tiles loaded and
 * time. Network time in the browser comes on top; this measures the search and decoding.
 */
import { open } from 'node:fs/promises';
import {
  buildProfile,
  planRoute,
  RoadNetwork,
  type RoadTileSource,
  type RouteGoal,
  totalAscent,
  wgs84ToLv95,
} from '@ohc/geo';
import { PMTiles, type RangeResponse, type Source } from 'pmtiles';

class FileSource implements Source {
  readonly #path: string;
  constructor(path: string) {
    this.#path = path;
  }
  getKey(): string {
    return this.#path;
  }
  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const file = await open(this.#path, 'r');
    try {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await file.read(buffer, 0, length, offset);
      const data = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + bytesRead);
      return { data };
    } finally {
      await file.close();
    }
  }
}

const ROUTES: [string, [number, number], [number, number]][] = [
  ['Genève to Romanshorn', [46.2044, 6.1432], [47.5656, 9.3794]],
  ['Basel to Lugano', [47.5596, 7.5886], [46.0037, 8.9511]],
  ['Bern to Zürich', [46.9481, 7.4474], [47.3769, 8.5417]],
];

async function main(): Promise<void> {
  const path = process.argv[2];
  if (!path) throw new Error('Usage: node bench-route.ts <archive.pmtiles>');
  const archive = new PMTiles(new FileSource(path));
  const metadata = (await archive.getMetadata()) as { zoom: number };
  for (const [name, from, to] of ROUTES) {
    for (const goal of ['shortest', 'least-climbing'] as RouteGoal[]) {
      const source: RoadTileSource = {
        zoom: metadata.zoom,
        async getTile(x, y) {
          const tile = await archive.getZxy(metadata.zoom, x, y);
          return tile ? new Uint8Array(tile.data) : null;
        },
      };
      const network = new RoadNetwork(source);
      const snap = async ([lat, lon]: [number, number]) => {
        const p = wgs84ToLv95(lat, lon);
        await network.loadAround(p, 500);
        const hit = network.nearest(p, 500);
        if (!hit) throw new Error(`No road near ${lat}, ${lon}`);
        return hit;
      };
      const started = performance.now();
      let tiles = 0;
      const route = await planRoute(network, await snap(from), await snap(to), {
        goal,
        onProgress: (n) => (tiles = n),
      });
      const seconds = (performance.now() - started) / 1000;
      const raw = route.profile();
      const smooth = buildProfile(
        raw.map((p) => p.distanceM),
        raw.map((p) => p.elevationM),
      );
      const climb = totalAscent(smooth.map((p) => p.elevationM));
      console.log(
        `${name}, ${goal}: ${(route.plannedM / 1000).toFixed(1)} km, ${Math.round(climb)} m climbing, ` +
          `${tiles} tile loads, ${seconds.toFixed(1)} s`,
      );
    }
  }
}

await main();
