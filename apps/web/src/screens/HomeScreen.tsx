import type { Workout } from '@ohc/core';
import { prepareRoute } from '@ohc/geo';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { BluetoothNotice, SensorRow, TrainerPanel } from '../components/devices.tsx';
import { RecentRides } from '../components/RecentRides.tsx';
import { WorkoutPicker } from '../components/WorkoutPicker.tsx';
import type { SensorSession } from '../devices/useSensor.ts';
import type { TrainerSession } from '../devices/useTrainer.ts';
import { km } from '../format.ts';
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
  settingsError: string | null;
  choice: RideChoice;
  onChoice: (change: Partial<RideChoice>) => void;
  workouts: WorkoutEntry[];
  onWorkoutsChanged: (selectId?: string | null) => void;
  onNewWorkout: () => void;
  onEditWorkout: (entry: WorkoutEntry) => void;
  onCopyWorkout: (workout: Workout) => void;
  onStart: (route: RouteSummary | null, workout: Workout | null) => void;
  starting: boolean;
  startError: string | null;
}) {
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
    loadDemoIndex().then(setDemos, (error: unknown) =>
      setListError(error instanceof Error ? error.message : String(error)),
    );
    void refreshImported();
  }, [refreshImported]);

  const routes = [...imported, ...demos];
  const selected = routes.find((r) => r.id === selectedId) ?? null;
  const flat = selectedId === FLAT_ROAD_ID;
  const workout = props.workouts.find((e) => e.workout.id === choice.workoutId)?.workout ?? null;
  const ready = (selected !== null || flat) && session.trainer !== null;
  const routeLabel = flat ? 'the flat road' : selected?.name;
  const startLabel = props.starting
    ? 'Loading route…'
    : !routeLabel
      ? 'Choose a route'
      : workout
        ? `Ride ${workout.name} on ${routeLabel}`
        : `Ride ${routeLabel}`;

  return (
    <main>
      <header>
        <h1>openHomeCycling</h1>
        <p>Indoor cycling on real Swiss roads.</p>
      </header>

      {props.account}

      <BluetoothNotice />

      <section aria-labelledby="trainer-heading">
        <h2 id="trainer-heading">1. Trainer</h2>
        <TrainerPanel session={session} />
        <SensorRow
          label="Heart-rate strap (optional)"
          session={heartRate}
          value={heartRate.reading === null ? null : `${heartRate.reading} bpm`}
        />
        <p className="meta">
          <a href="#/diagnostics">Trainer diagnostics</a>
        </p>
      </section>

      <section aria-labelledby="workout-heading">
        <h2 id="workout-heading">2. Workout</h2>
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
        <h2 id="route-heading">3. Route</h2>
        {workout && (
          <p className="meta">
            A workout runs on time. If the route ends first, it starts again from the beginning.
          </p>
        )}
        {listError && <p className="notice">{listError}</p>}
        <ul className="route-list" aria-label="Routes">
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
                  {km(route.lengthM)} km · {Math.round(route.ascentM)} m climbing
                  {route.source === 'imported' && ' · imported'}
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
                  aria-label={`Remove ${route.name}`}
                >
                  Remove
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
              <span className="route-name">Flat road</span>
              <span className="route-stats">No map, no climbs. Good for workouts.</span>
            </label>
          </li>
        </ul>
        <GpxImport
          onImported={(id) => {
            void refreshImported().then(() => setSelectedId(id));
          }}
        />
      </section>

      <section aria-labelledby="settings-heading">
        <h2 id="settings-heading">4. Settings</h2>
        <div className="settings">
          <NumberField
            label="Your FTP"
            unit="W"
            value={settings.ftpW}
            min={50}
            max={700}
            onChange={(ftpW) => updateSettings({ ftpW: Math.round(ftpW) })}
          />
          <NumberField
            label="Your weight"
            unit="kg"
            value={settings.riderMassKg}
            min={30}
            max={200}
            onChange={(riderMassKg) => updateSettings({ riderMassKg })}
          />
          <NumberField
            label="Bike weight"
            unit="kg"
            value={settings.bikeMassKg}
            min={3}
            max={30}
            onChange={(bikeMassKg) => updateSettings({ bikeMassKg })}
          />
          <NumberField
            label="Maximum heart rate (optional)"
            optional
            unit="bpm"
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
            Trainer difficulty: <output>{Math.round(settings.trainerDifficulty * 100)} %</output>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(settings.trainerDifficulty * 100)}
              onChange={(event) =>
                updateSettings({ trainerDifficulty: event.target.valueAsNumber / 100 })
              }
              aria-label="Trainer difficulty in percent"
            />
            <small>
              How much of the road's gradient you feel. At 50 %, a 10 % climb feels like 5 %. Your
              speed always follows the real gradient.
            </small>
          </label>
        </div>
        {props.settingsError && <p className="notice">{props.settingsError}</p>}
      </section>

      <section aria-labelledby="start-heading">
        <h2 id="start-heading" className="visually-hidden">
          Start
        </h2>
        {!session.trainer && <p>Connect a trainer, or use the simulated one, to start.</p>}
        {props.startError && <p className="notice">{props.startError}</p>}
        <button
          type="button"
          className="primary"
          disabled={!ready || props.starting}
          onClick={() => props.onStart(flat ? null : selected, workout)}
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
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const handle = async (file: File) => {
    setMessage(null);
    setProgress({ step: 'heights', done: 0 });
    try {
      const result = await importGpx(file, setProgress);
      setMessage(result.warning ?? `Imported “${result.route.name}”.`);
      onImported(result.route.id);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setProgress(null);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="import">
      <label className="button">
        Import GPX…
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
            ? `Fetching heights from swisstopo… ${Math.round(progress.done * 100)} %`
            : 'Checking bridges and tunnels…'}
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
