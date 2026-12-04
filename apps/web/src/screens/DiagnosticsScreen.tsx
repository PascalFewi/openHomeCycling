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
import { useI18n } from '../i18n/index.tsx';

type Mode = 'simulation' | 'erg';

/** Pairing and manual control, for checking a trainer works. See docs/HARDWARE_TEST.md. */
export function DiagnosticsScreen(props: {
  session: TrainerSession;
  heartRate: SensorSession<number>;
  log: (message: string) => void;
  entries: readonly string[];
}) {
  const { t, f } = useI18n();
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
          <a href="#/">← {t.common.back}</a>
        </p>
        <h1>{t.diagnostics.title}</h1>
        <p>{t.diagnostics.intro}</p>
      </header>

      <BluetoothNotice />

      <section aria-labelledby="trainer-heading">
        <h2 id="trainer-heading">{t.diagnostics.trainer}</h2>
        <TrainerPanel session={session} />
      </section>

      <section aria-labelledby="live-heading">
        <h2 id="live-heading">{t.diagnostics.live}</h2>
        <dl className="readings">
          <Reading label={t.ride.power} unit="W" testId="power" value={measurement?.powerW} />
          <Reading label={t.ride.cadence} unit={t.units.rpm} value={measurement?.cadenceRpm} />
          <Reading
            label={t.ride.heartRate}
            unit={t.units.bpm}
            value={heartRate.reading ?? measurement?.heartRateBpm}
          />
          <Reading
            label={t.diagnostics.trainerSpeed}
            unit={f.speedUnit}
            value={bikeData?.speedKph === undefined ? null : f.speed(bikeData.speedKph / 3.6)}
          />
        </dl>
      </section>

      <section aria-labelledby="control-heading">
        <h2 id="control-heading">{t.diagnostics.control}</h2>
        {trainer && session.connection !== 'connecting' && (
          <p data-testid="capabilities">
            {t.diagnostics.capabilities(
              trainer.capabilities.simulation ? t.common.yes : t.common.no,
              trainer.capabilities.erg ? t.common.yes : t.common.no,
            )}
            {range && ` ${t.diagnostics.powerRange(String(range.minW), String(range.maxW))}`}
          </p>
        )}
        <fieldset disabled={!usable}>
          <legend>
            {t.diagnostics.mode(mode === 'simulation' ? t.diagnostics.simulation : 'ERG')}
          </legend>
          <label>
            {t.diagnostics.gradient}: <output>{f.number(gradePercent, 1)} %</output>
            <input
              type="range"
              min={-10}
              max={20}
              step={0.5}
              value={gradePercent}
              onChange={(event) => applyGrade(event.target.valueAsNumber)}
              disabled={!trainer?.capabilities.simulation}
              aria-label={t.diagnostics.gradientInPercent}
            />
          </label>
          <label>
            {t.diagnostics.targetPower}: <output>{targetPowerW} W</output>
            <input
              type="range"
              min={Math.max(50, range?.minW ?? 50)}
              max={Math.min(600, range?.maxW ?? 600)}
              step={5}
              value={targetPowerW}
              onChange={(event) => applyTargetPower(event.target.valueAsNumber)}
              disabled={!trainer?.capabilities.erg}
              aria-label={t.diagnostics.targetPowerInWatts}
            />
          </label>
        </fieldset>
      </section>

      <section aria-labelledby="sensors-heading">
        <h2 id="sensors-heading">{t.diagnostics.sensors}</h2>
        <SensorRow
          label={t.diagnostics.heartRateStrap}
          session={heartRate}
          value={heartRate.reading === null ? null : `${heartRate.reading} ${t.units.bpm}`}
        />
        <SensorRow
          label={t.diagnostics.powerMeter}
          session={powerMeter}
          value={
            powerMeter.reading === null
              ? null
              : `${powerMeter.reading.powerW} W` +
                (powerMeter.reading.cadenceRpm === null
                  ? ''
                  : `, ${f.number(powerMeter.reading.cadenceRpm)} ${t.units.rpm}`)
          }
        />
      </section>

      <section aria-labelledby="raw-heading">
        <h2 id="raw-heading">{t.diagnostics.raw}</h2>
        <pre>{bikeData ? JSON.stringify(bikeData, null, 2) : t.diagnostics.noRaw}</pre>
      </section>

      <section aria-labelledby="log-heading">
        <h2 id="log-heading">{t.diagnostics.log}</h2>
        {entries.length === 0 ? (
          <p>{t.diagnostics.logEmpty}</p>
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
