import type { Track } from '@ohc/geo';
import { positionAt } from '@ohc/geo';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 renders tiles in a separate worker file that it cannot find once bundled; hand it
// the URL explicitly. The worker file is self-contained, so serving it as-is works.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

/** swisstopo's light base map, as vector tiles. */
export const SWISSTOPO_STYLE =
  'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.lightbasemap.vt/style.json';

const ATTRIBUTION = [
  '<a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noreferrer">© swisstopo</a>',
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>',
];

/** How often the camera follows the rider. More often wastes battery for no visible gain. */
const FOLLOW_INTERVAL_MS = 1000;

/**
 * The route on the swisstopo map with the rider's position. The map is loaded on demand,
 * and the ride carries on if it cannot be shown (no WebGL, or the tiles cannot be reached).
 */
export function RouteMap(props: { track: Track; distanceM: number }) {
  const { track, distanceM } = props;
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const lastFollow = useRef(0);
  const [follow, setFollow] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);

  // Create the map once per track.
  useEffect(() => {
    let cancelled = false;
    let created: MapLibreMap | null = null;
    void (async () => {
      try {
        const maplibre = await import('maplibre-gl');
        if (cancelled || !container.current) return;
        maplibre.setWorkerUrl(workerUrl);
        const start = track.points[0]!;
        created = new maplibre.Map({
          container: container.current,
          style: SWISSTOPO_STYLE,
          center: [start.lon, start.lat],
          zoom: 14,
          attributionControl: { compact: false, customAttribution: ATTRIBUTION },
        });
        created.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
        created.addControl(new maplibre.ScaleControl({ unit: 'metric' }), 'bottom-left');
        // Report only a map that never loaded; single missing tiles or icons are not worth it.
        created.on('error', () => {
          if (!created?.loaded())
            setProblem('The map could not be loaded. The ride works without it.');
        });
        created.on('dragstart', () => setFollow(false));
        created.on('load', () => {
          if (!created) return;
          setProblem(null);
          created.addSource('route', {
            type: 'geojson',
            data: {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: track.points.map((p) => [p.lon, p.lat]),
              },
            },
          });
          created.addLayer({
            id: 'route-casing',
            type: 'line',
            source: 'route',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': '#ffffff', 'line-width': 9 },
          });
          created.addLayer({
            id: 'route',
            type: 'line',
            source: 'route',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': '#c8102e', 'line-width': 5 },
          });
        });

        const dot = document.createElement('div');
        dot.className = 'rider-marker';
        dot.setAttribute('aria-label', 'Your position');
        marker.current = new maplibre.Marker({ element: dot, rotationAlignment: 'map' })
          .setLngLat([start.lon, start.lat])
          .addTo(created);
        map.current = created;
      } catch {
        if (!cancelled)
          setProblem('The map cannot be shown in this browser. The ride works without it.');
      }
    })();
    return () => {
      cancelled = true;
      created?.remove();
      map.current = null;
      marker.current = null;
    };
  }, [track]);

  // Move the rider and, if following, the camera.
  useEffect(() => {
    const position = positionAt(track, distanceM);
    marker.current?.setLngLat([position.lon, position.lat]).setRotation(position.bearingDeg);
    const now = performance.now();
    if (follow && map.current && now - lastFollow.current >= FOLLOW_INTERVAL_MS) {
      lastFollow.current = now;
      map.current.easeTo({ center: [position.lon, position.lat], duration: FOLLOW_INTERVAL_MS });
    }
  }, [track, distanceM, follow]);

  return (
    <div className="map-frame">
      <div ref={container} className="map" data-testid="map" />
      {!follow && (
        <button type="button" className="map-follow" onClick={() => setFollow(true)}>
          Follow rider
        </button>
      )}
      {problem && (
        <p className="map-problem" role="status">
          {problem}
        </p>
      )}
    </div>
  );
}
