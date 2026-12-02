import {
  buildProfile,
  type LatLon,
  lv95ToWgs84,
  planRoute,
  RoadPath,
  type RoadPoint,
  type RouteFile,
  type RouteGoal,
  RouteNotFoundError,
  totalAscent,
} from '@ohc/geo';
import { useEffect, useMemo, useRef, useState } from 'react';
import { km } from '../format.ts';
import { type MapMarker, SwissMap } from '../map/SwissMap.tsx';
import { loadRoadDataset, type RoadDataset } from '../roads/dataset.ts';
import {
  compass,
  type FreeRideStart,
  headingAt,
  PLACES,
  roadName,
  routeFileFromPath,
  snapToRoad,
} from '../roads/riding.ts';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Where a road point is on the map: distance 0 of a path starting there. */
function pointLatLon(point: RoadPoint): LatLon {
  const path = new RoadPath([{ edge: point.edge, forward: true, startM: -point.alongM }]);
  const { e, n } = path.positionAt(0);
  return lv95ToWgs84(e, n);
}

/** Choose where a free ride starts, or plan a route between two places. */
export function MapScreen(props: {
  mode: 'free' | 'plan';
  onFreeRide: (start: FreeRideStart) => void;
  onRoute: (file: RouteFile) => Promise<void>;
  onBack: () => void;
}) {
  const [dataset, setDataset] = useState<RoadDataset | null | 'loading'>('loading');
  useEffect(() => {
    let cancelled = false;
    void loadRoadDataset().then((d) => !cancelled && setDataset(d));
    return () => {
      cancelled = true;
    };
  }, []);

  const title = props.mode === 'free' ? 'Ride anywhere' : 'Plan a route';
  return (
    <main className="map-screen">
      <h1>{title}</h1>
      {dataset === 'loading' && <p role="status">Opening the road map of Switzerland…</p>}
      {dataset === null && (
        <p className="notice" role="alert">
          Free riding and route planning need the road dataset, which this copy of the app does not
          have. The person running it can add it as described in the self-hosting guide.
        </p>
      )}
      {dataset && dataset !== 'loading' && props.mode === 'free' && (
        <FreeStartPicker dataset={dataset} onChoose={props.onFreeRide} />
      )}
      {dataset && dataset !== 'loading' && props.mode === 'plan' && (
        <RoutePlanner dataset={dataset} onSave={props.onRoute} />
      )}
      <p>
        <button type="button" onClick={props.onBack}>
          Back
        </button>
      </p>
      {dataset && dataset !== 'loading' && (
        <p className="attribution">
          {dataset.attribution.join(' · ')}
          {dataset.built && ` · Road data of ${dataset.built}`}
        </p>
      )}
    </main>
  );
}

/** Snap clicks and place buttons to the nearest road, reporting progress and misses. */
function useSnap(dataset: RoadDataset) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const snap = async (lat: number, lon: number, place: boolean): Promise<RoadPoint | null> => {
    setBusy(true);
    setProblem(null);
    try {
      const point = await snapToRoad(dataset.network, lat, lon, place);
      if (!point) setProblem('There is no road for bicycles near there. Try closer to a road.');
      return point;
    } catch (error) {
      setProblem(`The roads could not be loaded: ${message(error)}`);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, problem, snap };
}

function Places(props: { onPick: (place: (typeof PLACES)[number]) => void; disabled: boolean }) {
  return (
    <div className="places" role="group" aria-label="Places">
      {PLACES.map((place) => (
        <button
          key={place.name}
          type="button"
          disabled={props.disabled}
          onClick={() => props.onPick(place)}
        >
          {place.name}
        </button>
      ))}
    </div>
  );
}

function FreeStartPicker(props: {
  dataset: RoadDataset;
  onChoose: (start: FreeRideStart) => void;
}) {
  const { busy, problem, snap } = useSnap(props.dataset);
  const [start, setStart] = useState<{ point: RoadPoint; place: string | null } | null>(null);
  const [forward, setForward] = useState(true);

  const pick = async (lat: number, lon: number, place: string | null) => {
    const point = await snap(lat, lon, place !== null);
    if (!point) return;
    setStart({ point, place });
    setForward(point.edge.forward);
  };

  const markers = useMemo<MapMarker[]>(
    () => (start ? [{ ...pointLatLon(start.point), kind: 'start', label: 'Start' }] : []),
    [start],
  );

  const name = start ? roadName(start.point.edge) : '';
  // "Free ride from Linthal" for a place; the road's name for a click on the map.
  const label = start ? (start.place?.split(',')[0] ?? name) : '';
  const directions = start
    ? [true, false].filter((f) => (f ? start.point.edge.forward : start.point.edge.backward))
    : [];

  return (
    <>
      <p>
        Click a road on the map, or start at one of these places. While riding you choose the way at
        every junction; without a choice you go straight on.
      </p>
      <Places disabled={busy} onPick={(place) => void pick(place.lat, place.lon, place.name)} />
      <SwissMap
        onPick={(p) => void pick(p.lat, p.lon, null)}
        markers={markers}
        fit={markers.length ? markers : undefined}
        label="Map: click a road to start there"
      />
      {busy && <p role="status">Finding the nearest road…</p>}
      {problem && <p role="alert">{problem}</p>}
      {start && (
        <section className="start-choice" aria-label="Start">
          <p data-testid="free-start">
            Start on <strong>{name}</strong>
            {start.place && ` near ${start.place}`}
            {start.point.edge.surface === 'gravel' && ' (gravel)'}
            {start.point.edge.surface === 'unpaved' && ' (unpaved)'}
          </p>
          {directions.length > 1 && (
            <fieldset className="inline">
              <legend>Heading</legend>
              {directions.map((f) => (
                <label key={String(f)}>
                  <input
                    type="radio"
                    name="heading"
                    checked={forward === f}
                    onChange={() => setForward(f)}
                  />
                  {compass(headingAt(start.point, f))}
                </label>
              ))}
            </fieldset>
          )}
          <button
            type="button"
            className="primary"
            onClick={() => props.onChoose({ point: start.point, forward, label })}
          >
            Start here
          </button>
        </section>
      )}
    </>
  );
}

function RoutePlanner(props: { dataset: RoadDataset; onSave: (file: RouteFile) => Promise<void> }) {
  const { busy, problem, snap } = useSnap(props.dataset);
  const [from, setFrom] = useState<{ point: RoadPoint; label: string } | null>(null);
  const [to, setTo] = useState<{ point: RoadPoint; label: string } | null>(null);
  const [goal, setGoal] = useState<RouteGoal>('shortest');
  const [preferPaved, setPreferPaved] = useState(true);
  const [planning, setPlanning] = useState<number | null>(null);
  const [result, setResult] = useState<RoadPath | null>(null);
  const [planProblem, setPlanProblem] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const pick = async (lat: number, lon: number, place: string | null) => {
    const point = await snap(lat, lon, place !== null);
    if (!point) return;
    const label = place?.split(',')[0] ?? roadName(point.edge);
    setResult(null);
    // The first pick is the start; every later one moves the destination.
    if (!from) setFrom({ point, label });
    else setTo({ point, label });
  };

  const plan = async () => {
    if (!from || !to) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setPlanning(0);
    setPlanProblem(null);
    setResult(null);
    try {
      const path = await planRoute(props.dataset.network, from.point, to.point, {
        goal,
        preferPaved,
        signal: controller.signal,
        onProgress: (tiles) => setPlanning(tiles),
      });
      setResult(path);
      setName(`${from.label} to ${to.label}`);
    } catch (error) {
      if (controller.signal.aborted) return;
      setPlanProblem(
        error instanceof RouteNotFoundError ? error.message : `Planning failed: ${message(error)}`,
      );
    } finally {
      if (abort.current === controller) setPlanning(null);
    }
  };

  const stats = useMemo(() => {
    if (!result) return null;
    const raw = result.profile();
    const smoothed = buildProfile(
      raw.map((p) => p.distanceM),
      raw.map((p) => p.elevationM),
    );
    return { lengthM: result.plannedM, ascentM: totalAscent(smoothed.map((p) => p.elevationM)) };
  }, [result]);
  const line = useMemo(() => (result ? result.line(0, result.plannedM) : []), [result]);
  const markers = useMemo<MapMarker[]>(() => {
    const list: MapMarker[] = [];
    if (from) list.push({ ...pointLatLon(from.point), kind: 'start', label: 'Start' });
    if (to) list.push({ ...pointLatLon(to.point), kind: 'end', label: 'Destination' });
    return list;
  }, [from, to]);

  const save = async () => {
    if (!result) return;
    setSaving(true);
    try {
      await props.onSave(
        routeFileFromPath(result, name.trim() || 'Planned route', props.dataset.attribution),
      );
    } catch (error) {
      setPlanProblem(`The route could not be saved: ${message(error)}`);
      setSaving(false);
    }
  };

  return (
    <>
      <p>
        Click where the route starts, then where it ends, or use the places below. Click again to
        move the destination.
      </p>
      <Places disabled={busy} onPick={(place) => void pick(place.lat, place.lon, place.name)} />
      <SwissMap
        onPick={(p) => void pick(p.lat, p.lon, null)}
        markers={markers}
        line={line}
        fit={line.length ? line : markers.length ? markers : undefined}
        label="Map: click the start and the destination"
      />
      {busy && <p role="status">Finding the nearest road…</p>}
      {problem && <p role="alert">{problem}</p>}
      <dl className="plan-ends">
        <dt>From</dt>
        <dd data-testid="plan-from">{from?.label ?? 'Not chosen yet'}</dd>
        <dt>To</dt>
        <dd data-testid="plan-to">{to?.label ?? 'Not chosen yet'}</dd>
      </dl>
      {from && (
        <p>
          <button
            type="button"
            className="link"
            onClick={() => {
              setFrom(null);
              setTo(null);
              setResult(null);
            }}
          >
            Start over
          </button>
        </p>
      )}
      <fieldset className="inline">
        <legend>Route</legend>
        <label>
          <input
            type="radio"
            name="goal"
            checked={goal === 'shortest'}
            onChange={() => setGoal('shortest')}
          />
          Shortest
        </label>
        <label>
          <input
            type="radio"
            name="goal"
            checked={goal === 'least-climbing'}
            onChange={() => setGoal('least-climbing')}
          />
          Least climbing
        </label>
        <label>
          <input
            type="checkbox"
            checked={preferPaved}
            onChange={(e) => setPreferPaved(e.target.checked)}
          />
          Paved roads where possible
        </label>
      </fieldset>
      <p className="actions">
        <button
          type="button"
          className="primary"
          disabled={!from || !to || planning !== null}
          onClick={() => void plan()}
        >
          {planning !== null ? 'Planning…' : 'Plan route'}
        </button>
        {planning !== null && (
          <span role="status">
            Loaded {planning} {planning === 1 ? 'area' : 'areas'} of roads
          </span>
        )}
      </p>
      {planProblem && <p role="alert">{planProblem}</p>}
      {result && stats && (
        <section className="plan-result" aria-label="Planned route">
          <p data-testid="plan-result">
            {km(stats.lengthM, 1)} km · {Math.round(stats.ascentM)} m climbing
          </p>
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
          </label>
          <button type="button" className="primary" disabled={saving} onClick={() => void save()}>
            Save and choose this route
          </button>
        </section>
      )}
    </>
  );
}
