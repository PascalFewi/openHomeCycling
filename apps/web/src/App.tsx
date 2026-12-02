import { prepareRoute, type PreparedRoute } from '@ohc/geo';
import { useCallback, useEffect, useState } from 'react';
import { createHeartRateMonitor } from './components/devices.tsx';
import { useSensor } from './devices/useSensor.ts';
import { useTrainer } from './devices/useTrainer.ts';
import type { FinishedRide } from './ride/export.ts';
import { loadRouteFile, type RouteSummary } from './routes/catalog.ts';
import { DiagnosticsScreen } from './screens/DiagnosticsScreen.tsx';
import { HomeScreen } from './screens/HomeScreen.tsx';
import { RideScreen } from './screens/RideScreen.tsx';
import { SummaryScreen } from './screens/SummaryScreen.tsx';
import { useSettings } from './settings.ts';

const LOG_LIMIT = 50;

type Screen =
  | { name: 'home' }
  | { name: 'ride'; route: PreparedRoute }
  | { name: 'summary'; ride: FinishedRide };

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
 * The app shell. Devices and settings live here so they survive moving between screens; a
 * trainer stays connected from the home screen through the ride to the summary.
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
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const page = useHashPage();

  const startRide = useCallback(async (summary: RouteSummary) => {
    setStarting(true);
    setStartError(null);
    try {
      const route = prepareRoute(await loadRouteFile(summary));
      setScreen({ name: 'ride', route });
    } catch (error) {
      setStartError(error instanceof Error ? error.message : String(error));
    } finally {
      setStarting(false);
    }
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
          route={screen.route}
          settings={settings}
          session={session}
          heartRateBpm={heartRate.reading}
          onFinished={(ride) => setScreen({ name: 'summary', ride })}
          onCancel={() => setScreen({ name: 'home' })}
          log={log}
        />
      );
    case 'summary':
      return <SummaryScreen ride={screen.ride} onDone={() => setScreen({ name: 'home' })} />;
    case 'home':
      return (
        <HomeScreen
          session={session}
          heartRate={heartRate}
          settings={settings}
          updateSettings={updateSettings}
          onStart={(route) => void startRide(route)}
          starting={starting}
          startError={startError}
        />
      );
  }
}
