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
import { useI18n } from '../i18n/index.tsx';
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
  const { t } = useI18n();
  const [dataset, setDataset] = useState<RoadDataset | null | 'loading'>('loading');
  useEffect(() => {
    let cancelled = false;
    void loadRoadDataset().then((d) => !cancelled && setDataset(d));
    return () => {
      cancelled = true;
    };
  }, []);

  const title = props.mode === 'free' ? t.map.anywhere : t.map.plan;
  return (
    <main className="map-screen">
      <h1>{title}</h1>
      {dataset === 'loading' && <p role="status">{t.map.opening}</p>}
      {dataset === null && (
        <p className="notice" role="alert">
          {t.map.noDataset}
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
          {t.common.back}
        </button>
      </p>
      {dataset && dataset !== 'loading' && (
        <p className="attribution">
          {dataset.attribution.join(' · ')}
          {dataset.built && ` · ${t.map.dataOf(dataset.built)}`}
        </p>
      )}
    </main>
  );
}

/** Snap clicks and place buttons to the nearest road, reporting progress and misses. */
function useSnap(dataset: RoadDataset) {
  const { t, errorText } = useI18n();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const snap = async (lat: number, lon: number, place: boolean): Promise<RoadPoint | null> => {
    setBusy(true);
    setProblem(null);
    try {
      const point = await snapToRoad(dataset.network, lat, lon, place);
      if (!point) setProblem(t.map.noRoad);
      return point;
    } catch (error) {
      setProblem(t.map.roadsFailed(errorText(error)));
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, problem, snap };
}

function Places(props: { onPick: (place: (typeof PLACES)[number]) => void; disabled: boolean }) {
  const { t } = useI18n();
  return (
    <div className="places" role="group" aria-label={t.map.places}>
      {PLACES.map((place) => (
        <button
          key={place.id}
          type="button"
          disabled={props.disabled}
          onClick={() => props.onPick(place)}
        >
          {t.map.placeNames[place.id]}
        </button>
      ))}
    </div>
  );
}

function FreeStartPicker(props: {
  dataset: RoadDataset;
  onChoose: (start: FreeRideStart) => void;
}) {
  const { t } = useI18n();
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
    () => (start ? [{ ...pointLatLon(start.point), kind: 'start', label: t.common.start }] : []),
    [start, t],
  );

  const name = start ? roadName(start.point.edge, t) : '';
  // "Free ride from Linthal" for a place; the road's name for a click on the map.
  const label = start ? (start.place?.split(',')[0] ?? name) : '';
  const directions = start
    ? [true, false].filter((f) => (f ? start.point.edge.forward : start.point.edge.backward))
    : [];

  return (
    <>
      <p>{t.map.freeIntro}</p>
      <Places
        disabled={busy}
        onPick={(place) => void pick(place.lat, place.lon, t.map.placeNames[place.id])}
      />
      <SwissMap
        onPick={(p) => void pick(p.lat, p.lon, null)}
        markers={markers}
        fit={markers.length ? markers : undefined}
        label={t.map.freeLabel}
      />
      {busy && <p role="status">{t.map.finding}</p>}
      {problem && <p role="alert">{problem}</p>}
      {start && (
        <section className="start-choice" aria-label={t.common.start}>
          <p data-testid="free-start">
            {t.map.startOn} <strong>{name}</strong>
            {start.place && ` ${t.map.near(start.place)}`}
            {start.point.edge.surface === 'gravel' && ` (${t.map.gravel})`}
            {start.point.edge.surface === 'unpaved' && ` (${t.map.unpaved})`}
          </p>
          {directions.length > 1 && (
            <fieldset className="inline">
              <legend>{t.map.heading}</legend>
              {directions.map((f) => (
                <label key={String(f)}>
                  <input
                    type="radio"
                    name="heading"
                    checked={forward === f}
                    onChange={() => setForward(f)}
                  />
                  {compass(headingAt(start.point, f), t)}
                </label>
              ))}
            </fieldset>
          )}
          <button
            type="button"
            className="primary"
            onClick={() => props.onChoose({ point: start.point, forward, label })}
          >
            {t.map.startHere}
          </button>
        </section>
      )}
    </>
  );
}

function RoutePlanner(props: { dataset: RoadDataset; onSave: (file: RouteFile) => Promise<void> }) {
  const { t, f, errorText } = useI18n();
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
    const label = place?.split(',')[0] ?? roadName(point.edge, t);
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
      setName(t.map.routeName(from.label, to.label));
    } catch (error) {
      if (controller.signal.aborted) return;
      setPlanProblem(
        error instanceof RouteNotFoundError ? errorText(error) : t.map.planFailed(errorText(error)),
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
    if (from) list.push({ ...pointLatLon(from.point), kind: 'start', label: t.common.start });
    if (to) list.push({ ...pointLatLon(to.point), kind: 'end', label: t.map.destination });
    return list;
  }, [from, to, t]);

  const save = async () => {
    if (!result) return;
    setSaving(true);
    try {
      await props.onSave(
        routeFileFromPath(result, name.trim() || t.map.defaultName, props.dataset.attribution),
      );
    } catch (error) {
      setPlanProblem(t.map.saveFailed(errorText(error)));
      setSaving(false);
    }
  };

  return (
    <>
      <p>{t.map.planIntro}</p>
      <Places
        disabled={busy}
        onPick={(place) => void pick(place.lat, place.lon, t.map.placeNames[place.id])}
      />
      <SwissMap
        onPick={(p) => void pick(p.lat, p.lon, null)}
        markers={markers}
        line={line}
        fit={line.length ? line : markers.length ? markers : undefined}
        label={t.map.planLabel}
      />
      {busy && <p role="status">{t.map.finding}</p>}
      {problem && <p role="alert">{problem}</p>}
      <dl className="plan-ends">
        <dt>{t.map.from}</dt>
        <dd data-testid="plan-from">{from?.label ?? t.map.notChosen}</dd>
        <dt>{t.map.to}</dt>
        <dd data-testid="plan-to">{to?.label ?? t.map.notChosen}</dd>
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
            {t.map.startOver}
          </button>
        </p>
      )}
      <fieldset className="inline">
        <legend>{t.map.route}</legend>
        <label>
          <input
            type="radio"
            name="goal"
            checked={goal === 'shortest'}
            onChange={() => setGoal('shortest')}
          />
          {t.map.shortest}
        </label>
        <label>
          <input
            type="radio"
            name="goal"
            checked={goal === 'least-climbing'}
            onChange={() => setGoal('least-climbing')}
          />
          {t.map.leastClimbing}
        </label>
        <label>
          <input
            type="checkbox"
            checked={preferPaved}
            onChange={(e) => setPreferPaved(e.target.checked)}
          />
          {t.map.preferPaved}
        </label>
      </fieldset>
      <p className="actions">
        <button
          type="button"
          className="primary"
          disabled={!from || !to || planning !== null}
          onClick={() => void plan()}
        >
          {planning !== null ? t.map.planning : t.map.planButton}
        </button>
        {planning !== null && <span role="status">{t.map.loadedAreas(planning)}</span>}
      </p>
      {planProblem && <p role="alert">{planProblem}</p>}
      {result && stats && (
        <section className="plan-result" aria-label={t.map.planned}>
          <p data-testid="plan-result">
            {f.distanceText(stats.lengthM)} · {t.common.climbing(f.heightText(stats.ascentM))}
          </p>
          <label>
            {t.common.name}
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
          </label>
          <button type="button" className="primary" disabled={saving} onClick={() => void save()}>
            {t.map.saveRoute}
          </button>
        </section>
      )}
    </>
  );
}
