import { type LatLon, lv95ToWgs84, type Lv95Point } from '@ohc/geo';
import type { GeoJSONSource, Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/index.tsx';
import { ChaseCamera, type ChaseRoad, type ChaseView, viewMoved } from './chase-camera.ts';
import {
  addLineLayers,
  lineFeature,
  loadMapLibre,
  MAPTERHORN_CREDIT,
  OSM_CREDIT,
  SWISSTOPO_CREDIT,
} from './maplibre.ts';

/** swisstopo's aerial images over Mapterhorn's terrain, which uses swissALTI3D in Switzerland. */
const STYLE: StyleSpecification = {
  version: 8,
  sources: {
    imagery: {
      type: 'raster',
      tiles: [
        'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
      ],
      tileSize: 256,
      maxzoom: 19,
      bounds: [5.9, 45.8, 10.55, 47.85],
    },
    terrain: {
      type: 'raster-dem',
      tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'],
      encoding: 'terrarium',
      tileSize: 512,
      maxzoom: 15,
    },
  },
  layers: [
    { id: 'ground', type: 'background', paint: { 'background-color': '#8b9a7b' } },
    { id: 'imagery', type: 'raster', source: 'imagery' },
  ],
  terrain: { source: 'terrain' },
  sky: {
    'sky-color': '#6fa8dc',
    'horizon-color': '#dbe9f4',
    'fog-color': '#dbe9f4',
    'sky-horizon-blend': 0.6,
    'horizon-fog-blend': 0.5,
    'fog-ground-blend': 0.8,
  },
};

/** Drawing more pixels than this per CSS pixel costs a lot and shows little on aerial images. */
const MAX_PIXEL_RATIO = 1.5;
/** How far down the picture the rider is, as a fraction of its height. */
const RIDER_AT = 0.74;

/**
 * The ride in 3D: a camera following the rider over terrain with aerial images. The rider is
 * always at the same place in the picture, so the marker is a fixed element on top of it.
 */
export function RideView3D(props: {
  line: readonly LatLon[];
  road: ChaseRoad;
  distanceM: number;
  speedMps: number;
}) {
  const { t } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const [inTunnel, setInTunnel] = useState(false);
  const [problem, setProblem] = useState<'not-loaded' | 'not-shown' | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    let cancelled = false;
    let created: MapLibreMap | null = null;
    let frame = 0;
    void (async () => {
      try {
        const maplibre = await loadMapLibre();
        if (cancelled || !container.current) return;
        const start = latest.current.road.at(latest.current.distanceM);
        const centre = lv95ToWgs84(start.e, start.n);
        const view3d = new maplibre.Map({
          container: container.current,
          style: STYLE,
          center: [centre.lon, centre.lat],
          zoom: 16,
          maxPitch: 85,
          // The camera is aimed at the height of the road, which on a bridge is not the ground.
          centerClampedToGround: false,
          interactive: false,
          pixelRatio: Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO),
          attributionControl: {
            compact: false,
            customAttribution: [SWISSTOPO_CREDIT, MAPTERHORN_CREDIT, OSM_CREDIT],
          },
        });
        created = view3d;
        map.current = view3d;

        let imagesSeen = false;
        view3d.on('data', (event) => {
          if (event.dataType === 'source' && 'tile' in event && event.sourceId === 'imagery') {
            imagesSeen = true;
            setProblem(null);
          }
        });
        view3d.on('error', () => {
          // Single missing tiles are not worth reporting.
          if (!imagesSeen) setProblem('not-loaded');
        });
        view3d.on('style.load', () => {
          addLineLayers(view3d);
          setReady(true);
        });

        const pad = () =>
          view3d.setPadding({
            top: view3d.getContainer().clientHeight * (2 * RIDER_AT - 1),
            bottom: 0,
            left: 0,
            right: 0,
          });
        pad();
        view3d.on('resize', pad);

        const lngLat = (p: Lv95Point) => {
          const { lat, lon } = lv95ToWgs84(p.e, p.n);
          return new maplibre.LngLat(lon, lat);
        };
        const terrain = (p: Lv95Point) =>
          view3d.getTerrain() ? view3d.queryTerrainElevation(lngLat(p)) : null;
        const camera = new ChaseCamera();
        let shown: ChaseView | null = null;
        let last = performance.now();
        const draw = (now: number) => {
          frame = requestAnimationFrame(draw);
          const dtS = Math.min(1, Math.max(0, (now - last) / 1000));
          last = now;
          const { road, distanceM, speedMps } = latest.current;
          const view = camera.update(road, { distanceM, speedMps }, terrain, dtS);
          setInTunnel(view.inTunnel);
          if (!viewMoved(shown, view)) return;
          shown = view;
          view3d.jumpTo(
            view3d.calculateCameraOptionsFromTo(
              lngLat(view.eye),
              view.eyeHeightM,
              lngLat(view.target),
              view.targetHeightM,
            ),
          );
        };
        frame = requestAnimationFrame(draw);
      } catch {
        if (!cancelled) setProblem('not-shown');
      }
    })();
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      created?.remove();
      map.current = null;
      setReady(false);
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    (map.current?.getSource('line') as GeoJSONSource | undefined)?.setData(lineFeature(props.line));
  }, [ready, props.line]);

  return (
    <div className="map-frame">
      <div
        ref={container}
        className="map map-3d"
        data-testid="view-3d"
        aria-label={t.ride.view3dLabel}
      />
      <div
        className="rider-marker rider-marker-3d"
        style={{ top: `${RIDER_AT * 100}%` }}
        aria-hidden="true"
      />
      {problem ? (
        <p className="map-problem" role="status">
          {problem === 'not-loaded' ? t.ride.view3dNotLoaded : t.ride.view3dNotShown}
        </p>
      ) : (
        inTunnel && <p className="map-problem">{t.ride.inTunnel}</p>
      )}
    </div>
  );
}
