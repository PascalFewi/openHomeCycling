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
  if (bluetoothAvailable) return null;
  return (
    <p className="notice" role="status">
      This browser cannot connect to Bluetooth devices. Use Chrome or Edge on Windows, macOS,
      Android or ChromeOS. You can still try the simulated trainer.
    </p>
  );
}

export function ConnectionBadge({ state }: { state: ConnectionState }) {
  return (
    <span className={`badge badge-${state}`} data-testid="connection">
      {state}
    </span>
  );
}

/** Connect, show and disconnect the trainer. */
export function TrainerPanel({ session }: { session: TrainerSession }) {
  const { trainer } = session;
  if (trainer) {
    return (
      <>
        <p>
          <strong data-testid="trainer-name">{trainer.name}</strong>{' '}
          <ConnectionBadge state={session.connection} />
        </p>
        {session.connection === 'reconnecting' && (
          <p className="notice" role="status">
            Connection lost. Trying to reconnect. Check that the trainer is powered and in range.
          </p>
        )}
        <button type="button" onClick={session.disconnect}>
          Disconnect
        </button>
      </>
    );
  }
  return (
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
  );
}

export function Reading(props: {
  label: string;
  unit: string;
  value: number | string | null | undefined;
  digits?: number;
  testId?: string;
}) {
  const { value } = props;
  const text =
    value === null || value === undefined
      ? '–'
      : typeof value === 'number'
        ? value.toFixed(props.digits ?? 0)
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
