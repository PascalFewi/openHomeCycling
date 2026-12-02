import type { LatLon } from '@ohc/geo';
import type { GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl';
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

/** Switzerland, for a map with nothing on it yet. */
const SWITZERLAND: LatLon = { lat: 46.8, lon: 8.23 };

export interface MapPosition extends LatLon {
  bearingDeg: number;
}

export interface MapMarker extends LatLon {
  kind: 'start' | 'end';
  label: string;
}

const emptyLine = (coords: readonly LatLon[]) => ({
  type: 'Feature' as const,
  properties: {},
  geometry: { type: 'LineString' as const, coordinates: coords.map((p) => [p.lon, p.lat]) },
});

/**
 * The swisstopo map with a line (a route, or the road ahead), the rider, and markers. Created
 * once; its contents update in place. The app carries on if the map cannot be shown (no WebGL,
 * or the tiles cannot be reached).
 */
export function SwissMap(props: {
  line?: readonly LatLon[];
  position?: MapPosition | null;
  markers?: readonly MapMarker[];
  /** Called with the clicked position; the cursor becomes a crosshair. */
  onPick?: (point: LatLon) => void;
  /** Fit the view to these points when they change. */
  fit?: readonly LatLon[];
  label?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const riderMarker = useRef<Marker | null>(null);
  const pinMarkers = useRef<Marker[]>([]);
  const maplibreModule = useRef<typeof import('maplibre-gl') | null>(null);
  const lastFollow = useRef(0);
  const [ready, setReady] = useState(false);
  const [follow, setFollow] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const onPick = useRef(props.onPick);
  onPick.current = props.onPick;
  const initial = useRef(props.position ?? props.line?.[0] ?? props.fit?.[0] ?? SWITZERLAND);
  const initialZoom = useRef(props.position || props.line?.length ? 14 : 7);

  useEffect(() => {
    let cancelled = false;
    let created: MapLibreMap | null = null;
    void (async () => {
      try {
        const maplibre = await import('maplibre-gl');
        if (cancelled || !container.current) return;
        maplibreModule.current = maplibre;
        maplibre.setWorkerUrl(workerUrl);
        created = new maplibre.Map({
          container: container.current,
          style: SWISSTOPO_STYLE,
          center: [initial.current.lon, initial.current.lat],
          zoom: initialZoom.current,
          attributionControl: { compact: false, customAttribution: ATTRIBUTION },
        });
        created.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
        created.addControl(new maplibre.ScaleControl({ unit: 'metric' }), 'bottom-left');
        // Report only a map that never loaded; single missing tiles or icons are not worth it.
        created.on('error', () => {
          if (!created?.loaded()) setProblem('The map could not be loaded.');
        });
        created.on('dragstart', () => setFollow(false));
        created.on('click', (event) =>
          onPick.current?.({ lat: event.lngLat.lat, lon: event.lngLat.lng }),
        );
        created.on('load', () => {
          if (!created) return;
          setProblem(null);
          created.addSource('line', { type: 'geojson', data: emptyLine([]) });
          created.addLayer({
            id: 'line-casing',
            type: 'line',
            source: 'line',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': '#ffffff', 'line-width': 9 },
          });
          created.addLayer({
            id: 'line',
            type: 'line',
            source: 'line',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': '#c8102e', 'line-width': 5 },
          });
          setReady(true);
        });
        map.current = created;
      } catch {
        if (!cancelled) setProblem('The map cannot be shown in this browser.');
      }
    })();
    return () => {
      cancelled = true;
      created?.remove();
      map.current = null;
      riderMarker.current = null;
      pinMarkers.current = [];
      setReady(false);
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    (map.current?.getSource('line') as GeoJSONSource | undefined)?.setData(
      emptyLine(props.line ?? []),
    );
  }, [ready, props.line]);

  useEffect(() => {
    const maplibre = maplibreModule.current;
    if (!ready || !maplibre || !map.current) return;
    for (const marker of pinMarkers.current) marker.remove();
    pinMarkers.current = (props.markers ?? []).map((m) => {
      const element = document.createElement('div');
      element.className = `map-pin map-pin-${m.kind}`;
      element.setAttribute('aria-label', m.label);
      element.title = m.label;
      return new maplibre.Marker({ element }).setLngLat([m.lon, m.lat]).addTo(map.current!);
    });
  }, [ready, props.markers]);

  useEffect(() => {
    if (!ready || !map.current || !props.fit || props.fit.length === 0) return;
    const lons = props.fit.map((p) => p.lon);
    const lats = props.fit.map((p) => p.lat);
    map.current.fitBounds(
      [
        [Math.min(...lons), Math.min(...lats)],
        [Math.max(...lons), Math.max(...lats)],
      ],
      { padding: 40, maxZoom: 15, duration: 0 },
    );
  }, [ready, props.fit]);

  // The rider, and the camera when following.
  const position = props.position;
  useEffect(() => {
    const maplibre = maplibreModule.current;
    if (!ready || !maplibre || !map.current || !position) return;
    if (!riderMarker.current) {
      const dot = document.createElement('div');
      dot.className = 'rider-marker';
      dot.setAttribute('aria-label', 'Your position');
      riderMarker.current = new maplibre.Marker({ element: dot, rotationAlignment: 'map' })
        .setLngLat([position.lon, position.lat])
        .addTo(map.current);
    }
    riderMarker.current.setLngLat([position.lon, position.lat]).setRotation(position.bearingDeg);
    const now = performance.now();
    if (follow && now - lastFollow.current >= FOLLOW_INTERVAL_MS) {
      lastFollow.current = now;
      map.current.easeTo({ center: [position.lon, position.lat], duration: FOLLOW_INTERVAL_MS });
    }
  }, [ready, position, follow]);

  return (
    <div className={props.onPick ? 'map-frame picking' : 'map-frame'}>
      <div ref={container} className="map" data-testid="map" aria-label={props.label} />
      {position && !follow && (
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
