import {
  type ConnectionState,
  type GattLink,
  HeartRateMonitor,
  PowerMeter,
  type PowerMeterReading,
} from '@ohc/trainer';
import { isWebBluetoothAvailable } from '@ohc/trainer/web-bluetooth';
import type { SensorSession } from '../devices/useSensor.ts';
import type { TrainerSession } from '../devices/useTrainer.ts';
import { useI18n } from '../i18n/index.tsx';

export const bluetoothAvailable = isWebBluetoothAvailable();

export function createHeartRateMonitor(link: GattLink, onReading: (bpm: number | null) => void) {
  const monitor = new HeartRateMonitor(link);
  monitor.onHeartRate(onReading);
  return monitor;
}

export function createPowerMeter(
  link: GattLink,
  onReading: (reading: PowerMeterReading | null) => void,
) {
  const meter = new PowerMeter(link);
  meter.onReading(onReading);
  return meter;
}

export function BluetoothNotice() {
  const { t } = useI18n();
  if (bluetoothAvailable) return null;
  return (
    <p className="notice" role="status">
      {t.devices.noBluetooth}
    </p>
  );
}

export function ConnectionBadge({ state }: { state: ConnectionState }) {
  const { t } = useI18n();
  return (
    <span className={`badge badge-${state}`} data-testid="connection">
      {t.devices.state[state]}
    </span>
  );
}

/** Connect, show and disconnect the trainer. */
export function TrainerPanel({ session }: { session: TrainerSession }) {
  const { t } = useI18n();
  const { trainer } = session;
  if (trainer) {
    return (
      <>
        <p>
          <strong data-testid="trainer-name">
            {session.source === 'simulated' ? t.devices.simulated : trainer.name}
          </strong>{' '}
          <ConnectionBadge state={session.connection} />
        </p>
        {session.connection === 'reconnecting' && (
          <p className="notice" role="status">
            {t.devices.lost}
          </p>
        )}
        <button type="button" onClick={session.disconnect}>
          {t.devices.disconnect}
        </button>
      </>
    );
  }
  return (
    <>
      <p>{t.devices.closeOthers}</p>
      <div className="actions">
        <button
          type="button"
          onClick={() => void session.connectBluetooth()}
          disabled={!bluetoothAvailable || session.busy}
        >
          {t.devices.connectTrainer}
        </button>
        <button type="button" onClick={session.connectSimulated} disabled={session.busy}>
          {t.devices.useSimulated}
        </button>
      </div>
    </>
  );
}

export function Reading(props: {
  label: string;
  unit: string;
  value: number | string | null | undefined;
  digits?: number;
  testId?: string;
}) {
  const { f } = useI18n();
  const { value } = props;
  const text =
    value === null || value === undefined
      ? '–'
      : typeof value === 'number'
        ? f.number(value, props.digits)
        : value;
  return (
    <div>
      <dt>{props.label}</dt>
      <dd>
        <span data-testid={props.testId}>{text}</span> <small>{props.unit}</small>
      </dd>
    </div>
  );
}

export function SensorRow<Reading>(props: {
  label: string;
  value: string | null;
  session: SensorSession<Reading>;
}) {
  const { t } = useI18n();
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
          {t.devices.disconnect}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void session.connect()}
          disabled={!bluetoothAvailable || session.busy}
        >
          {t.devices.connect}
        </button>
      )}
    </p>
  );
}
