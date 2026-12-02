import { RoadNetwork, type RoadTileSource, ROAD_TILE_VERSION } from '@ohc/geo';
import { PMTiles } from 'pmtiles';

/**
 * Where the road dataset is. It is served next to the app (GitHub Pages and the Docker image
 * both put it there), so no other site learns where anyone rides. Can be pointed elsewhere at
 * build time with VITE_ROADS_URL.
 */
export const ROADS_URL: string =
  (import.meta.env.VITE_ROADS_URL as string | undefined) ??
  `${import.meta.env.BASE_URL}roads/roads-switzerland.pmtiles`;

export interface RoadDataset {
  network: RoadNetwork;
  /** Credit lines to show wherever the dataset is used. */
  attribution: string[];
  /** When the dataset was built, as YYYY-MM-DD. */
  built: string;
}

interface Metadata {
  format?: string;
  format_version?: number;
  zoom?: number;
  built?: string;
  attribution?: string[];
}

let loading: Promise<RoadDataset | null> | null = null;

/**
 * Open the road dataset, once. Resolves to null when there is none (a static copy of the app
 * without it, or a server that does not have it yet), so free riding is simply not offered.
 */
export function loadRoadDataset(): Promise<RoadDataset | null> {
  loading ??= open().then(
    (dataset) => {
      if (!dataset) loading = null; // ask again next time; it may have been added since
      return dataset;
    },
    () => {
      loading = null;
      return null;
    },
  );
  return loading;
}

async function open(): Promise<RoadDataset | null> {
  const archive = new PMTiles(new URL(ROADS_URL, location.href).toString());
  const metadata = (await archive.getMetadata()) as Metadata;
  if (metadata.format !== 'ohc-roads' || typeof metadata.zoom !== 'number') return null;
  if (metadata.format_version !== ROAD_TILE_VERSION) {
    throw new Error(`Road dataset format ${metadata.format_version} is not supported`);
  }
  const zoom = metadata.zoom;
  const source: RoadTileSource = {
    zoom,
    async getTile(x, y) {
      const tile = await archive.getZxy(zoom, x, y);
      return tile ? new Uint8Array(tile.data) : null;
    },
  };
  return {
    network: new RoadNetwork(source),
    attribution: metadata.attribution ?? [],
    built: metadata.built ?? '',
  };
}
