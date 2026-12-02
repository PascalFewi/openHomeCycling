import { useState } from 'react';
import {
  BluetoothNotice,
  createPowerMeter,
  Reading,
  SensorRow,
  TrainerPanel,
} from '../components/devices.tsx';
import { useSensor } from '../devices/useSensor.ts';
import type { SensorSession } from '../devices/useSensor.ts';
import type { TrainerSession } from '../devices/useTrainer.ts';

type Mode = 'simulation' | 'erg';

/** Pairing and manual control, for checking a trainer works. See docs/HARDWARE_TEST.md. */
export function DiagnosticsScreen(props: {
  session: TrainerSession;
  heartRate: SensorSession<number>;
  log: (message: string) => void;
  entries: readonly string[];
}) {
  const { session, heartRate, log, entries } = props;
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
        <p>
          <a href="#/">← Back</a>
        </p>
        <h1>Trainer diagnostics</h1>
        <p>Check that a trainer connects, reports power and responds to resistance changes.</p>
      </header>

      <BluetoothNotice />

      <section aria-labelledby="trainer-heading">
        <h2 id="trainer-heading">Trainer</h2>
        <TrainerPanel session={session} />
      </section>

      <section aria-labelledby="live-heading">
        <h2 id="live-heading">Live values</h2>
        <dl className="readings">
          <Reading label="Power" unit="W" testId="power" value={measurement?.powerW} />
          <Reading label="Cadence" unit="rpm" value={measurement?.cadenceRpm} />
          <Reading
            label="Heart rate"
            unit="bpm"
            value={heartRate.reading ?? measurement?.heartRateBpm}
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
