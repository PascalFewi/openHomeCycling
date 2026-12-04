import type { Workout } from '@ohc/core';
import { prepareRoute } from '@ohc/geo';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { BluetoothNotice, SensorRow, TrainerPanel } from '../components/devices.tsx';
import { RecentRides } from '../components/RecentRides.tsx';
import { WorkoutPicker } from '../components/WorkoutPicker.tsx';
import type { SensorSession } from '../devices/useSensor.ts';
import type { TrainerSession } from '../devices/useTrainer.ts';
import { type Language, LANGUAGES, useI18n } from '../i18n/index.tsx';
import type { FreeRideStart } from '../roads/riding.ts';
import {
  type ImportProgress,
  importGpx,
  loadDemoIndex,
  type RouteSummary,
} from '../routes/catalog.ts';
import type { Settings } from '../settings.ts';
import { routeStore } from '../storage/db.ts';
import type { WorkoutEntry } from '../workouts/library.ts';

/** Route choice meaning: no route, ride a flat road without a map. */
export const FLAT_ROAD_ID = 'flat-road';
/** Route choice meaning: ride anywhere from the chosen start, turning at junctions. */
export const FREE_RIDE_ID = 'free-ride';

export interface RideChoice {
  routeId: string | null;
  workoutId: string | null;
}

export function HomeScreen(props: {
  /** Sign-in or account line, when the app is served by a server. */
  account: ReactNode;
  session: TrainerSession;
  heartRate: SensorSession<number>;
  settings: Settings;
  updateSettings: (change: Partial<Settings>) => void;
  /** Why the last change of settings did not reach the account, or null. */
  settingsError: unknown;
  choice: RideChoice;
  onChoice: (change: Partial<RideChoice>) => void;
  workouts: WorkoutEntry[];
  onWorkoutsChanged: (selectId?: string | null) => void;
  onNewWorkout: () => void;
  onEditWorkout: (entry: WorkoutEntry) => void;
  onCopyWorkout: (workout: Workout) => void;
  /** A route, a free ride, or null for the flat road. */
  onStart: (route: RouteSummary | 'free-ride' | null, workout: Workout | null) => void;
  starting: boolean;
  startError: string | null;
  /** Whether the road dataset is there, so free riding and route planning can be offered. */
  roadsAvailable: boolean;
  freeStart: FreeRideStart | null;
}) {
  const { t, f, errorText, language, setLanguage } = useI18n();
  const { session, heartRate, settings, updateSettings, choice, onChoice } = props;
  const [demos, setDemos] = useState<RouteSummary[]>([]);
  const [imported, setImported] = useState<RouteSummary[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const selectedId = choice.routeId;
  const setSelectedId = (routeId: string | null) => onChoice({ routeId });

  const refreshImported = useCallback(async () => {
    try {
      const files = await routeStore.list();
      setImported(
        files.map((file) => {
          const prepared = prepareRoute(file);
          return {
            id: file.id,
            name: file.name,
            description: file.description,
            lengthM: prepared.lengthM,
            ascentM: prepared.ascentM,
            source: 'imported' as const,
          };
        }),
      );
    } catch {
      // No browser storage: imported routes are simply not listed.
    }
  }, []);

  useEffect(() => {
    loadDemoIndex().then(setDemos, (error: unknown) => setListError(errorText(error)));
    void refreshImported();
  }, [refreshImported, errorText]);

  const routes = [
    ...imported,
    ...demos.map((route) => ({
      ...route,
      ...(t.demoRoutes as Partial<Record<string, { name: string; description: string }>>)[route.id],
    })),
  ];
  const selected = routes.find((r) => r.id === selectedId) ?? null;
  const flat = selectedId === FLAT_ROAD_ID;
  const free = selectedId === FREE_RIDE_ID && props.freeStart !== null;
  const workout = props.workouts.find((e) => e.workout.id === choice.workoutId)?.workout ?? null;
  const ready = (selected !== null || flat || free) && session.trainer !== null;
  const routeLabel = flat
    ? t.home.onFlatRoad
    : free
      ? t.home.onFreeRide(props.freeStart!.label)
      : selected?.name;
  const startLabel = props.starting
    ? t.home.loadingRoute
    : !routeLabel
      ? t.home.chooseRoute
      : workout
        ? t.home.rideOn(workout.name, routeLabel)
        : t.home.ride(routeLabel);

  return (
    <main>
      <header className="home-header">
        <div>
          <h1>openHomeCycling</h1>
          <p>{t.home.tagline}</p>
        </div>
        <label>
          <span className="visually-hidden">{t.language}</span>
          <select
            value={language}
            onChange={(event) => setLanguage(event.target.value as Language)}
            data-testid="language"
          >
            {Object.entries(LANGUAGES).map(([code, name]) => (
              <option key={code} value={code} lang={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </header>

      {props.account}

      <BluetoothNotice />

      <section aria-labelledby="trainer-heading">
        <h2 id="trainer-heading">{t.home.trainer}</h2>
        <TrainerPanel session={session} />
        <SensorRow
          label={t.home.heartRateStrap}
          session={heartRate}
          value={heartRate.reading === null ? null : `${heartRate.reading} ${t.units.bpm}`}
        />
        <p className="meta">
          <a href="#/diagnostics">{t.home.diagnostics}</a>
        </p>
      </section>

      <section aria-labelledby="workout-heading">
        <h2 id="workout-heading">{t.home.workout}</h2>
        <WorkoutPicker
          entries={props.workouts}
          selectedId={choice.workoutId}
          onSelect={(workoutId) => onChoice({ workoutId })}
          ftpW={settings.ftpW}
          onNew={props.onNewWorkout}
          onEdit={props.onEditWorkout}
          onCopy={props.onCopyWorkout}
          onChanged={props.onWorkoutsChanged}
        />
      </section>

      <section aria-labelledby="route-heading">
        <h2 id="route-heading">{t.home.route}</h2>
        {workout && <p className="meta">{t.home.routesRepeat}</p>}
        {listError && <p className="notice">{listError}</p>}
        <ul className="route-list" aria-label={t.home.routes}>
          {props.roadsAvailable && (
            <li>
              <label className={free ? 'route selected' : 'route'}>
                <input
                  type="radio"
                  name="route"
                  value={FREE_RIDE_ID}
                  checked={free}
                  disabled={!props.freeStart}
                  onChange={() => setSelectedId(FREE_RIDE_ID)}
                />
                <span className="route-name">{t.home.freeRide}</span>
                <span className="route-stats">
                  {props.freeStart
                    ? t.home.freeRideFrom(props.freeStart.label)
                    : t.home.freeRideAnywhere}
                </span>
              </label>
              <a href="#/free" className="button">
                {props.freeStart ? t.home.changeStart : t.home.chooseStart}
              </a>
            </li>
          )}
          {routes.map((route) => (
            <li key={route.id}>
              <label className={route.id === selectedId ? 'route selected' : 'route'}>
                <input
                  type="radio"
                  name="route"
                  value={route.id}
                  checked={route.id === selectedId}
                  onChange={() => setSelectedId(route.id)}
                />
                <span className="route-name">{route.name}</span>
                <span className="route-stats">
                  {f.distanceText(route.lengthM)} · {t.common.climbing(f.heightText(route.ascentM))}
                  {route.source === 'imported' &&
                    ` · ${route.id.startsWith('planned-') ? t.home.planned : t.home.importedRoute}`}
                </span>
                {route.description && (
                  <span className="route-description">{route.description}</span>
                )}
              </label>
              {route.source === 'imported' && (
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    void routeStore.delete(route.id).then(refreshImported);
                    if (selectedId === route.id) setSelectedId(null);
                  }}
                  aria-label={t.home.removeRoute(route.name)}
                >
                  {t.common.remove}
                </button>
              )}
            </li>
          ))}
          <li>
            <label className={flat ? 'route selected' : 'route'}>
              <input
                type="radio"
                name="route"
                value={FLAT_ROAD_ID}
                checked={flat}
                onChange={() => setSelectedId(FLAT_ROAD_ID)}
              />
              <span className="route-name">{t.home.flatRoad}</span>
              <span className="route-stats">{t.home.flatRoadHint}</span>
            </label>
          </li>
        </ul>
        {props.roadsAvailable && (
          <p>
            <a href="#/plan">{t.home.planRoute}</a>
          </p>
        )}
        <GpxImport
          onImported={(id) => {
            void refreshImported().then(() => setSelectedId(id));
          }}
        />
      </section>

      <section aria-labelledby="settings-heading">
        <h2 id="settings-heading">{t.home.settings}</h2>
        <div className="settings">
          <NumberField
            label={t.home.ftp}
            unit="W"
            value={settings.ftpW}
            min={50}
            max={700}
            onChange={(ftpW) => updateSettings({ ftpW: Math.round(ftpW) })}
          />
          <NumberField
            label={t.home.weight}
            unit={f.weightUnit}
            value={f.toWeight(settings.riderMassKg)}
            min={Math.ceil(f.toWeight(30))}
            max={Math.floor(f.toWeight(200))}
            onChange={(weight) => updateSettings({ riderMassKg: f.fromWeight(weight) })}
          />
          <NumberField
            label={t.home.bikeWeight}
            unit={f.weightUnit}
            value={f.toWeight(settings.bikeMassKg)}
            min={Math.ceil(f.toWeight(3))}
            max={Math.floor(f.toWeight(30))}
            onChange={(weight) => updateSettings({ bikeMassKg: f.fromWeight(weight) })}
          />
          <NumberField
            label={t.home.maxHeartRate}
            optional
            unit={t.units.bpm}
            value={settings.maxHeartRateBpm}
            min={100}
            max={230}
            onChange={(maxHeartRateBpm) =>
              updateSettings({
                maxHeartRateBpm: maxHeartRateBpm === null ? null : Math.round(maxHeartRateBpm),
              })
            }
          />
          <label>
            {t.home.difficulty}: <output>{Math.round(settings.trainerDifficulty * 100)} %</output>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(settings.trainerDifficulty * 100)}
              onChange={(event) =>
                updateSettings({ trainerDifficulty: event.target.valueAsNumber / 100 })
              }
              aria-label={t.home.difficultyInPercent}
            />
            <small>{t.home.difficultyHint}</small>
          </label>
          <fieldset className="inline">
            <legend>{t.home.units}</legend>
            {(['metric', 'imperial'] as const).map((units) => (
              <label key={units}>
                <input
                  type="radio"
                  name="units"
                  checked={settings.units === units}
                  onChange={() => updateSettings({ units })}
                />
                {t.home[units]}
              </label>
            ))}
          </fieldset>
        </div>
        {props.settingsError !== null && (
          <p className="notice">{t.home.notSynced(errorText(props.settingsError))}</p>
        )}
      </section>

      <section aria-labelledby="start-heading">
        <h2 id="start-heading" className="visually-hidden">
          {t.common.start}
        </h2>
        {!session.trainer && <p>{t.home.connectFirst}</p>}
        {props.startError && <p className="notice">{props.startError}</p>}
        <button
          type="button"
          className="primary"
          disabled={!ready || props.starting}
          onClick={() => props.onStart(flat ? null : free ? 'free-ride' : selected, workout)}
        >
          {startLabel}
        </button>
      </section>

      <RecentRides />
    </main>
  );
}

/**
 * A number with limits. With a null value the field may be left empty, which sets null;
 * otherwise it must hold a number.
 */
function NumberField<T extends number | null>(props: {
  label: string;
  unit: string;
  value: T;
  min: number;
  max: number;
  optional?: boolean;
  onChange: (value: T) => void;
}) {
  const { optional = false } = props;
  const shown = props.value === null ? '' : String(props.value);
  const [text, setText] = useState(shown);
  const input = useRef<HTMLInputElement>(null);
  // Settings can change from elsewhere (signing in loads the account's); follow them unless
  // the rider is typing here.
  useEffect(() => {
    if (document.activeElement !== input.current) setText(shown);
  }, [shown]);
  return (
    <label>
      {props.label}
      <span className="number-field">
        <input
          ref={input}
          type="number"
          inputMode="decimal"
          min={props.min}
          max={props.max}
          step={0.5}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (optional && event.target.value === '') return props.onChange(null as T);
            const value = event.target.valueAsNumber;
            if (Number.isFinite(value) && value >= props.min && value <= props.max)
              props.onChange(value as T);
          }}
          onBlur={() => setText(shown)}
        />
        <span>{props.unit}</span>
      </span>
    </label>
  );
}

function GpxImport({ onImported }: { onImported: (id: string) => void }) {
  const { t, errorText } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const handle = async (file: File) => {
    setMessage(null);
    setProgress({ step: 'heights', done: 0 });
    try {
      const result = await importGpx(file, setProgress);
      setMessage(result.warning ? errorText(result.warning) : t.common.imported(result.route.name));
      onImported(result.route.id);
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setProgress(null);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="import">
      <label className="button">
        {t.home.importGpx}
        <input
          ref={input}
          type="file"
          accept=".gpx,application/gpx+xml"
          className="visually-hidden"
          disabled={progress !== null}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void handle(file);
          }}
        />
      </label>
      {progress && (
        <span role="status">
          {progress.step === 'heights'
            ? t.home.fetchingHeights(String(Math.round(progress.done * 100)))
            : t.home.checkingBridges}
        </span>
      )}
      {message && (
        <span role="status" data-testid="import-message">
          {message}
        </span>
      )}
    </div>
  );
}
