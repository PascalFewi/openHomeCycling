import {
  type ConnectionState,
  type GattLink,
  HeartRateMonitor,
  PowerMeter,
  type PowerMeterReading,
} from '@ohc/trainer';
import { isWebBluetoothAvailable } from '@ohc/trainer/web-bluetooth';
import { useCallback, useState } from 'react';
import { useSensor } from './devices/useSensor.ts';
import { useTrainer } from './devices/useTrainer.ts';

const bluetoothAvailable = isWebBluetoothAvailable();
const LOG_LIMIT = 50;

type Mode = 'simulation' | 'erg';

function createHeartRateMonitor(link: GattLink, onReading: (bpm: number | null) => void) {
  const monitor = new HeartRateMonitor(link);
  monitor.onHeartRate(onReading);
  return monitor;
}

function createPowerMeter(link: GattLink, onReading: (reading: PowerMeterReading | null) => void) {
  const meter = new PowerMeter(link);
  meter.onReading(onReading);
  return meter;
}

export function App() {
  const [entries, setEntries] = useState<string[]>([]);
  const log = useCallback((message: string) => {
    const time = new Date().toLocaleTimeString();
    setEntries((previous) => [`${time}  ${message}`, ...previous].slice(0, LOG_LIMIT));
  }, []);

  const session = useTrainer(log);
  const heartRate = useSensor('heartRate', createHeartRateMonitor, log);
  const powerMeter = useSensor('powerMeter', createPowerMeter, log);

  const [mode, setMode] = useState<Mode>('simulation');
  const [gradePercent, setGradePercent] = useState(0);
  const [targetPowerW, setTargetPowerW] = useState(150);

  const { trainer, measurement, bikeData } = session;
  const usable = trainer !== null && session.connection === 'connected';
  const range = trainer?.capabilities.powerRange;

  const send = (action: Promise<void>) => {
    action.catch((error: unknown) => {
      log(`Command failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  };
  const applyGrade = (percent: number) => {
    setGradePercent(percent);
    setMode('simulation');
    if (trainer) send(trainer.setGrade(percent / 100));
  };
  const applyTargetPower = (watts: number) => {
    setTargetPowerW(watts);
    setMode('erg');
    if (trainer) send(trainer.setTargetPower(watts));
  };

  return (
    <main>
      <header>
        <h1>openHomeCycling</h1>
        <p>Trainer pairing and diagnostics</p>
      </header>

      {!bluetoothAvailable && (
        <p className="notice" role="status">
          This browser cannot connect to Bluetooth devices. Use Chrome or Edge on Windows, macOS,
          Android or ChromeOS. You can still try the simulated trainer.
        </p>
      )}

      <section aria-labelledby="trainer-heading">
        <h2 id="trainer-heading">Trainer</h2>
        {trainer ? (
          <>
            <p>
              <strong data-testid="trainer-name">{trainer.name}</strong>{' '}
              <ConnectionBadge state={session.connection} />
            </p>
            {session.connection === 'reconnecting' && (
              <p className="notice" role="status">
                Connection lost. Trying to reconnect. Check that the trainer is powered and in
                range.
              </p>
            )}
            <button type="button" onClick={session.disconnect}>
              Disconnect
            </button>
          </>
        ) : (
          <>
            <p>
              Close other cycling apps first, on this and nearby devices. A trainer accepts only one
              Bluetooth connection at a time.
            </p>
            <div className="actions">
              <button
                type="button"
                onClick={() => void session.connectBluetooth()}
                disabled={!bluetoothAvailable || session.busy}
              >
                Connect trainer
              </button>
              <button type="button" onClick={session.connectSimulated} disabled={session.busy}>
                Use simulated trainer
              </button>
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="live-heading">
        <h2 id="live-heading">Live values</h2>
        <dl className="readings">
          <Reading label="Power" unit="W" testId="power" value={measurement?.powerW} digits={0} />
          <Reading label="Cadence" unit="rpm" value={measurement?.cadenceRpm} digits={0} />
          <Reading
            label="Heart rate"
            unit="bpm"
            value={heartRate.reading ?? measurement?.heartRateBpm}
            digits={0}
          />
          <Reading label="Trainer speed" unit="km/h" value={bikeData?.speedKph} digits={1} />
        </dl>
      </section>

      <section aria-labelledby="control-heading">
        <h2 id="control-heading">Resistance control</h2>
        {trainer && session.connection !== 'connecting' && (
          <p data-testid="capabilities">
            Gradient simulation: {trainer.capabilities.simulation ? 'yes' : 'no'}. ERG mode:{' '}
            {trainer.capabilities.erg ? 'yes' : 'no'}.
            {range && ` Power range: ${range.minW} to ${range.maxW} W.`}
          </p>
        )}
        <fieldset disabled={!usable}>
          <legend>Mode: {mode === 'simulation' ? 'gradient simulation' : 'ERG'}</legend>
          <label>
            Gradient: <output>{gradePercent.toFixed(1)} %</output>
            <input
              type="range"
              min={-10}
              max={20}
              step={0.5}
              value={gradePercent}
              onChange={(event) => applyGrade(event.target.valueAsNumber)}
              disabled={!trainer?.capabilities.simulation}
              aria-label="Gradient in percent"
            />
          </label>
          <label>
            Target power: <output>{targetPowerW} W</output>
            <input
              type="range"
              min={Math.max(50, range?.minW ?? 50)}
              max={Math.min(600, range?.maxW ?? 600)}
              step={5}
              value={targetPowerW}
              onChange={(event) => applyTargetPower(event.target.valueAsNumber)}
              disabled={!trainer?.capabilities.erg}
              aria-label="Target power in watts"
            />
          </label>
        </fieldset>
      </section>

      <section aria-labelledby="sensors-heading">
        <h2 id="sensors-heading">Other sensors</h2>
        <SensorRow
          label="Heart-rate strap"
          session={heartRate}
          value={heartRate.reading === null ? null : `${heartRate.reading} bpm`}
        />
        <SensorRow
          label="Power meter"
          session={powerMeter}
          value={
            powerMeter.reading === null
              ? null
              : `${powerMeter.reading.powerW} W` +
                (powerMeter.reading.cadenceRpm === null
                  ? ''
                  : `, ${powerMeter.reading.cadenceRpm.toFixed(0)} rpm`)
          }
        />
      </section>

      <section aria-labelledby="raw-heading">
        <h2 id="raw-heading">Raw trainer data</h2>
        <pre>
          {bikeData ? JSON.stringify(bikeData, null, 2) : 'No data from a Bluetooth trainer.'}
        </pre>
      </section>

      <section aria-labelledby="log-heading">
        <h2 id="log-heading">Log</h2>
        {entries.length === 0 ? (
          <p>Nothing yet.</p>
        ) : (
          <ol className="log" data-testid="log">
            {entries.map((entry, index) => (
              <li key={entries.length - index}>{entry}</li>
            ))}
          </ol>
        )}
      </section>
    </main>
  );
}

function ConnectionBadge({ state }: { state: ConnectionState }) {
  return (
    <span className={`badge badge-${state}`} data-testid="connection">
      {state}
    </span>
  );
}

function Reading(props: {
  label: string;
  unit: string;
  value: number | null | undefined;
  digits: number;
  testId?: string;
}) {
  const known = props.value !== null && props.value !== undefined;
  return (
    <div>
      <dt>{props.label}</dt>
      <dd>
        <span data-testid={props.testId}>{known ? props.value!.toFixed(props.digits) : '–'}</span>{' '}
        <small>{props.unit}</small>
      </dd>
    </div>
  );
}

function SensorRow(props: {
  label: string;
  value: string | null;
  session: {
    name: string | null;
    connection: ConnectionState;
    busy: boolean;
    connect: () => Promise<void>;
    disconnect: () => void;
  };
}) {
  const { session } = props;
  return (
    <p className="sensor">
      <span>
        {props.label}
        {session.name && (
          <>
            : <strong>{session.name}</strong> <ConnectionBadge state={session.connection} />
            {props.value && ` ${props.value}`}
          </>
        )}
      </span>
      {session.name ? (
        <button type="button" onClick={session.disconnect}>
          Disconnect
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void session.connect()}
          disabled={!bluetoothAvailable || session.busy}
        >
          Connect
        </button>
      )}
    </p>
  );
}
