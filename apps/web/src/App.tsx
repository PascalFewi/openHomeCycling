import type { Workout } from '@ohc/core';
import { prepareRoute } from '@ohc/geo';
import { useCallback, useEffect, useState } from 'react';
import { createHeartRateMonitor } from './components/devices.tsx';
import { useSensor } from './devices/useSensor.ts';
import { useTrainer } from './devices/useTrainer.ts';
import type { FinishedRide } from './ride/export.ts';
import type { RideSetup } from './ride/useRideSession.ts';
import { loadRouteFile, type RouteSummary } from './routes/catalog.ts';
import { BuilderScreen } from './screens/BuilderScreen.tsx';
import { DiagnosticsScreen } from './screens/DiagnosticsScreen.tsx';
import { HomeScreen, type RideChoice } from './screens/HomeScreen.tsx';
import { RideScreen } from './screens/RideScreen.tsx';
import { SummaryScreen } from './screens/SummaryScreen.tsx';
import { useSettings } from './settings.ts';
import { rideStore, workoutStore } from './storage/db.ts';
import { blankWorkout, copyWorkout, listWorkouts, type WorkoutEntry } from './workouts/library.ts';

const LOG_LIMIT = 50;

type Screen =
  | { name: 'home' }
  | { name: 'ride'; setup: RideSetup }
  | { name: 'summary'; ride: FinishedRide; saved: boolean | null }
  | { name: 'builder'; workout: Workout };

function useHashPage(): string {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const onChange = () => setHash(location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

/**
 * The app shell. Devices, settings and the rider's choices live here so they survive moving
 * between screens; a trainer stays connected from the home screen through the ride to the
 * summary.
 */
export function App() {
  const [entries, setEntries] = useState<string[]>([]);
  const log = useCallback((message: string) => {
    const time = new Date().toLocaleTimeString();
    setEntries((previous) => [`${time}  ${message}`, ...previous].slice(0, LOG_LIMIT));
  }, []);

  const session = useTrainer(log);
  const heartRate = useSensor('heartRate', createHeartRateMonitor, log);
  const [settings, updateSettings] = useSettings();
  const [screen, setScreen] = useState<Screen>({ name: 'home' });
  const [choice, setChoice] = useState<RideChoice>({ routeId: null, workoutId: null });
  const [workouts, setWorkouts] = useState<WorkoutEntry[]>([]);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const page = useHashPage();

  const refreshWorkouts = useCallback(async (selectId?: string | null) => {
    setWorkouts(await listWorkouts());
    if (selectId !== undefined) setChoice((c) => ({ ...c, workoutId: selectId }));
  }, []);
  useEffect(() => {
    void refreshWorkouts();
  }, [refreshWorkouts]);

  const startRide = useCallback(async (summary: RouteSummary | null, workout: Workout | null) => {
    setStarting(true);
    setStartError(null);
    try {
      const route = summary ? prepareRoute(await loadRouteFile(summary)) : null;
      setScreen({ name: 'ride', setup: { route, workout } });
    } catch (error) {
      setStartError(error instanceof Error ? error.message : String(error));
    } finally {
      setStarting(false);
    }
  }, []);

  const finishRide = useCallback((ride: FinishedRide) => {
    setScreen({ name: 'summary', ride, saved: null });
    if (ride.recording.samples.length === 0) return;
    rideStore.put({ ...ride, id: `ride-${crypto.randomUUID()}` }).then(
      () => setScreen((s) => (s.name === 'summary' && s.ride === ride ? { ...s, saved: true } : s)),
      () =>
        setScreen((s) => (s.name === 'summary' && s.ride === ride ? { ...s, saved: false } : s)),
    );
  }, []);

  // Diagnostics is reachable from the home screen but must not interrupt a ride.
  if (page === '#/diagnostics' && screen.name === 'home') {
    return (
      <DiagnosticsScreen session={session} heartRate={heartRate} log={log} entries={entries} />
    );
  }

  switch (screen.name) {
    case 'ride':
      return (
        <RideScreen
          setup={screen.setup}
          settings={settings}
          session={session}
          heartRateBpm={heartRate.reading}
          onFinished={finishRide}
          onCancel={() => setScreen({ name: 'home' })}
          log={log}
        />
      );
    case 'summary':
      return (
        <SummaryScreen
          ride={screen.ride}
          saved={screen.saved}
          ftpW={settings.ftpW}
          onSetFtp={(ftpW) => updateSettings({ ftpW })}
          onDone={() => setScreen({ name: 'home' })}
        />
      );
    case 'builder':
      return (
        <BuilderScreen
          initial={screen.workout}
          ftpW={settings.ftpW}
          onSave={async (workout) => {
            await workoutStore.put(workout);
            await refreshWorkouts(workout.id);
            setScreen({ name: 'home' });
          }}
          onCancel={() => setScreen({ name: 'home' })}
        />
      );
    case 'home':
      return (
        <HomeScreen
          session={session}
          heartRate={heartRate}
          settings={settings}
          updateSettings={updateSettings}
          choice={choice}
          onChoice={(change) => setChoice((c) => ({ ...c, ...change }))}
          workouts={workouts}
          onWorkoutsChanged={(selectId) => void refreshWorkouts(selectId)}
          onNewWorkout={() => setScreen({ name: 'builder', workout: blankWorkout() })}
          onEditWorkout={(workout) => setScreen({ name: 'builder', workout })}
          onCopyWorkout={(workout) => setScreen({ name: 'builder', workout: copyWorkout(workout) })}
          onStart={(route, workout) => void startRide(route, workout)}
          starting={starting}
          startError={startError}
        />
      );
  }
}
