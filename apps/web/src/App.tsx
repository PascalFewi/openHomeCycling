import type { Workout } from '@ohc/core';
import { prepareRoute } from '@ohc/geo';
import type { Visibility } from '@ohc/server/api';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AccountPanel } from './account/AccountPanel.tsx';
import { useAccount } from './account/useAccount.ts';
import { createHeartRateMonitor } from './components/devices.tsx';
import { useSensor } from './devices/useSensor.ts';
import { useTrainer } from './devices/useTrainer.ts';
import type { FinishedRide } from './ride/export.ts';
import type { RideSetup } from './ride/useRideSession.ts';
import { loadRouteFile, type RouteSummary } from './routes/catalog.ts';
import { AccountScreen } from './screens/AccountScreen.tsx';
import { BuilderScreen } from './screens/BuilderScreen.tsx';
import { DiagnosticsScreen } from './screens/DiagnosticsScreen.tsx';
import { FREE_RIDE_ID, HomeScreen, type RideChoice } from './screens/HomeScreen.tsx';
import { LibraryScreen } from './screens/LibraryScreen.tsx';
import { MapScreen } from './screens/MapScreen.tsx';
import { loadRoadDataset } from './roads/dataset.ts';
import { type FreeRideStart, prepareFreeRide } from './roads/riding.ts';
import { RideScreen } from './screens/RideScreen.tsx';
import { type RideSaved, SummaryScreen } from './screens/SummaryScreen.tsx';
import { useSettings } from './settings.ts';
import { browserRides, routeStore } from './storage/db.ts';
import { browserStores, createServerStores, StoresContext } from './storage/stores.ts';
import { blankWorkout, copyWorkout, listWorkouts, type WorkoutEntry } from './workouts/library.ts';

const LOG_LIMIT = 50;

type Screen =
  | { name: 'home' }
  | { name: 'ride'; setup: RideSetup }
  | { name: 'summary'; ride: FinishedRide; saved: RideSaved | null }
  | { name: 'builder'; workout: Workout; visibility: Visibility | null };

/**
 * Pages reached by address: `#/diagnostics`, `#/library`, `#/account`, a shared workout
 * `#/workout/<id>` and an invite `#/invite/<token>`.
 */
type Page =
  | { name: 'none' }
  | { name: 'diagnostics' | 'library' | 'account' | 'free' | 'plan' }
  | { name: 'workout'; id: string }
  | { name: 'invite'; token: string };

const SIMPLE_PAGES = ['diagnostics', 'library', 'account', 'free', 'plan'] as const;

function parsePage(hash: string): Page {
  const [, name = '', arg = ''] = /^#\/([a-z]+)(?:\/(.+))?$/.exec(hash) ?? [];
  const simple = SIMPLE_PAGES.find((p) => p === name);
  if (simple) return { name: simple };
  if (name === 'workout' && arg) return { name, id: decodeURIComponent(arg) };
  if (name === 'invite' && arg) return { name, token: arg };
  return { name: 'none' };
}

function usePage(): [Page, (hash: string) => void] {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const onChange = () => setHash(location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const go = useCallback((next: string) => {
    if (next) location.hash = next;
    else history.pushState(null, '', location.pathname + location.search);
    setHash(next);
  }, []);
  return [useMemo(() => parsePage(hash), [hash]), go];
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The app shell. Devices, settings and the rider's choices live here so they survive moving
 * between screens; a trainer stays connected from the home screen through the ride to the
 * summary. Signed in to a server, workouts and rides are kept there; otherwise in the browser.
 */
export function App() {
  const [entries, setEntries] = useState<string[]>([]);
  const log = useCallback((message: string) => {
    const time = new Date().toLocaleTimeString();
    setEntries((previous) => [`${time}  ${message}`, ...previous].slice(0, LOG_LIMIT));
  }, []);

  const account = useAccount();
  const signedIn = account.state.status === 'signed-in' ? account.state.me : null;
  const userId = signedIn?.user.id ?? null;
  const stores = useMemo(() => (userId ? createServerStores() : browserStores), [userId]);

  const session = useTrainer(log);
  const heartRate = useSensor('heartRate', createHeartRateMonitor, log);
  const [settings, updateSettings, settingsError] = useSettings(account.state);
  const [screen, setScreen] = useState<Screen>({ name: 'home' });
  const [choice, setChoice] = useState<RideChoice>({ routeId: null, workoutId: null });
  const [workouts, setWorkouts] = useState<WorkoutEntry[]>([]);
  // A library workout chosen to ride without saving it.
  const [borrowed, setBorrowed] = useState<WorkoutEntry | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [page, go] = usePage();
  const [roadsAvailable, setRoadsAvailable] = useState(false);
  const [freeStart, setFreeStart] = useState<FreeRideStart | null>(null);
  useEffect(() => {
    void loadRoadDataset().then((dataset) => setRoadsAvailable(dataset !== null));
  }, []);

  const refreshWorkouts = useCallback(
    async (selectId?: string | null) => {
      setWorkouts(await listWorkouts(stores));
      if (selectId !== undefined) setChoice((c) => ({ ...c, workoutId: selectId }));
    },
    [stores],
  );
  useEffect(() => {
    void refreshWorkouts();
    const onChange = () => void refreshWorkouts();
    window.addEventListener('ohc:data-changed', onChange);
    return () => window.removeEventListener('ohc:data-changed', onChange);
  }, [refreshWorkouts]);

  const allWorkouts = useMemo(
    () =>
      borrowed && !workouts.some((e) => e.workout.id === borrowed.workout.id)
        ? [borrowed, ...workouts]
        : workouts,
    [borrowed, workouts],
  );

  const startRide = useCallback(
    async (summary: RouteSummary | 'free-ride' | null, workout: Workout | null) => {
      setStarting(true);
      setStartError(null);
      try {
        if (summary === 'free-ride') {
          const dataset = await loadRoadDataset();
          if (!dataset || !freeStart)
            throw new Error('The road map of Switzerland is not available');
          const path = await prepareFreeRide(dataset.network, freeStart);
          const freeRide = {
            path,
            network: dataset.network,
            name: `Free ride from ${freeStart.label}`,
            attribution: dataset.attribution,
          };
          setScreen({ name: 'ride', setup: { route: null, workout, freeRide } });
          return;
        }
        const route = summary ? prepareRoute(await loadRouteFile(summary)) : null;
        setScreen({ name: 'ride', setup: { route, workout } });
      } catch (error) {
        setStartError(message(error));
      } finally {
        setStarting(false);
      }
    },
    [freeStart],
  );

  const finishRide = useCallback(
    (ride: FinishedRide) => {
      setScreen({ name: 'summary', ride, saved: null });
      if (ride.recording.samples.length === 0) return;
      const stored = { ...ride, id: `ride-${crypto.randomUUID()}` };
      const show = (saved: RideSaved) =>
        setScreen((s) => (s.name === 'summary' && s.ride === ride ? { ...s, saved } : s));
      stores.rides.put(stored).then(
        () => show({ where: stores.kind === 'server' ? 'account' : 'browser' }),
        (error: unknown) => {
          if (stores.kind === 'browser') return show({ where: 'nowhere' });
          // The server is away: keep the ride here rather than lose it.
          browserRides.put(stored).then(
            () => show({ where: 'browser-instead', reason: message(error) }),
            () => show({ where: 'nowhere' }),
          );
        },
      );
    },
    [stores],
  );

  const home = () => {
    go('');
    setScreen({ name: 'home' });
  };

  const edit = (workout: Workout, visibility: Visibility | null) =>
    setScreen({
      name: 'builder',
      workout,
      visibility: stores.kind === 'server' ? (visibility ?? 'private') : null,
    });

  const content = () => {
    // Pages reached by address must not interrupt a ride.
    if (screen.name === 'home') {
      if (page.name === 'diagnostics') {
        return (
          <DiagnosticsScreen session={session} heartRate={heartRate} log={log} entries={entries} />
        );
      }
      if (signedIn && page.name === 'account') {
        return <AccountScreen me={signedIn} onBack={home} />;
      }
      if (page.name === 'free' || page.name === 'plan') {
        return (
          <MapScreen
            mode={page.name}
            onBack={home}
            onFreeRide={(start) => {
              setFreeStart(start);
              setChoice((c) => ({ ...c, routeId: FREE_RIDE_ID }));
              home();
            }}
            onRoute={async (file) => {
              await routeStore.put(file);
              setChoice((c) => ({ ...c, routeId: file.id }));
              home();
            }}
          />
        );
      }
      if (signedIn && (page.name === 'library' || page.name === 'workout')) {
        return (
          <LibraryScreen
            sharedId={page.name === 'workout' ? page.id : null}
            ftpW={settings.ftpW}
            onBack={home}
            onSavedChanged={() => void refreshWorkouts()}
            onRide={(entry) => {
              const known = workouts.find((e) => e.workout.id === entry.workout.id);
              if (!known) {
                setBorrowed({
                  workout: entry.workout,
                  source: entry.mine ? 'mine' : 'saved',
                  owner: entry.owner,
                });
              }
              setChoice((c) => ({ ...c, workoutId: entry.workout.id }));
              home();
            }}
            onCopy={(workout) => {
              go('');
              edit(copyWorkout(workout), 'private');
            }}
          />
        );
      }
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
            visibility={screen.visibility}
            ftpW={settings.ftpW}
            onSave={async (workout, visibility) => {
              await stores.workouts.put(workout, visibility);
              await refreshWorkouts(workout.id);
              setScreen({ name: 'home' });
            }}
            onCancel={() => setScreen({ name: 'home' })}
          />
        );
      case 'home':
        return (
          <HomeScreen
            account={
              <AccountPanel account={account} invite={page.name === 'invite' ? page.token : null} />
            }
            session={session}
            heartRate={heartRate}
            settings={settings}
            updateSettings={updateSettings}
            settingsError={settingsError}
            choice={choice}
            onChoice={(change) => setChoice((c) => ({ ...c, ...change }))}
            workouts={allWorkouts}
            onWorkoutsChanged={(selectId) => void refreshWorkouts(selectId)}
            onNewWorkout={() => edit(blankWorkout(), 'private')}
            onEditWorkout={(entry) => edit(entry.workout, entry.visibility ?? null)}
            onCopyWorkout={(workout) => edit(copyWorkout(workout), 'private')}
            onStart={(route, workout) => void startRide(route, workout)}
            starting={starting}
            startError={startError}
            roadsAvailable={roadsAvailable}
            freeStart={freeStart}
          />
        );
    }
  };

  return <StoresContext.Provider value={stores}>{content()}</StoresContext.Provider>;
}
