import type { LatLon } from '@ohc/geo';
import type { Map as MapLibreMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 renders tiles in a separate worker file that it cannot find once bundled; hand it
// the URL explicitly. The worker file is self-contained, so serving it as-is works.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

/** MapLibre, loaded the first time a map is shown. */
export async function loadMapLibre(): Promise<typeof import('maplibre-gl')> {
  const maplibre = await import('maplibre-gl');
  maplibre.setWorkerUrl(workerUrl);
  return maplibre;
}

export const SWISSTOPO_CREDIT =
  '<a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noreferrer">© swisstopo</a>';
export const OSM_CREDIT =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>';
export const MAPTERHORN_CREDIT =
  '<a href="https://mapterhorn.com/attribution" target="_blank" rel="noreferrer">© Mapterhorn</a>';

export const lineFeature = (coords: readonly LatLon[]) => ({
  type: 'Feature' as const,
  properties: {},
  geometry: { type: 'LineString' as const, coordinates: coords.map((p) => [p.lon, p.lat]) },
});

/** The source `line` and its layers: the route, or the road ahead. */
export function addLineLayers(map: MapLibreMap): void {
  map.addSource('line', { type: 'geojson', data: lineFeature([]) });
  map.addLayer({
    id: 'line-casing',
    type: 'line',
    source: 'line',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': 9 },
  });
  map.addLayer({
    id: 'line',
    type: 'line',
    source: 'line',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#c8102e', 'line-width': 5 },
  });
}
