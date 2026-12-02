import type { ConnectionState, GattDevice, GattLink } from '@ohc/trainer';
import { type DeviceKind, isChooserCancelled, requestDevice } from '@ohc/trainer/web-bluetooth';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface SensorSession<Reading> {
  name: string | null;
  connection: ConnectionState;
  reading: Reading | null;
  busy: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
}

/**
 * Owns the connection to one standalone sensor. `create` builds the driver for a link and wires
 * its readings to `onReading`; it must be a stable function.
 */
export function useSensor<Reading>(
  kind: DeviceKind,
  create: (link: GattLink, onReading: (reading: Reading | null) => void) => GattDevice,
  log: (message: string) => void,
): SensorSession<Reading> {
  const [name, setName] = useState<string | null>(null);
  const [connection, setConnection] = useState<ConnectionState>('disconnected');
  const [reading, setReading] = useState<Reading | null>(null);
  const [busy, setBusy] = useState(false);
  const release = useRef<(() => void) | null>(null);

  const detach = useCallback(() => {
    release.current?.();
    release.current = null;
    setName(null);
    setConnection('disconnected');
    setReading(null);
  }, []);

  const connect = useCallback(async () => {
    setBusy(true);
    try {
      const link = await requestDevice(kind);
      detach();
      const device = create(link, setReading);
      const off = device.onConnectionChange((state) => {
        setConnection(state);
        log(`${device.name}: ${state}`);
      });
      release.current = () => {
        off();
        void device.disconnect();
      };
      setName(device.name);
      await device.connect();
    } catch (error) {
      if (!isChooserCancelled(error)) {
        log(`Could not connect: ${error instanceof Error ? error.message : String(error)}`);
        detach();
      }
    } finally {
      setBusy(false);
    }
  }, [kind, create, detach, log]);

  useEffect(() => () => release.current?.(), []);

  return { name, connection, reading, busy, connect, disconnect: detach };
}
