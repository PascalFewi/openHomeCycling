import {
  type ConnectionState,
  FtmsTrainer,
  gradientRider,
  type IndoorBikeData,
  type MachineStatus,
  SimulatedTrainer,
  type Trainer,
  type TrainerMeasurement,
} from '@ohc/trainer';
import { isChooserCancelled, requestDevice } from '@ohc/trainer/web-bluetooth';
import { useCallback, useEffect, useRef, useState } from 'react';

const SIMULATION_STEP_S = 0.1;

export interface TrainerSession {
  trainer: Trainer | null;
  source: 'bluetooth' | 'simulated' | null;
  connection: ConnectionState;
  measurement: TrainerMeasurement | null;
  /** Last raw data packet from a Bluetooth trainer, for diagnostics. */
  bikeData: IndoorBikeData | null;
  /** True while the device chooser is open or the first connection is being made. */
  busy: boolean;
  connectBluetooth: () => Promise<void>;
  connectSimulated: () => void;
  disconnect: () => void;
}

/** Owns the connection to one trainer, real or simulated, for the lifetime of the page. */
export function useTrainer(log: (message: string) => void): TrainerSession {
  const [trainer, setTrainer] = useState<Trainer | null>(null);
  const [source, setSource] = useState<TrainerSession['source']>(null);
  const [connection, setConnection] = useState<ConnectionState>('disconnected');
  const [measurement, setMeasurement] = useState<TrainerMeasurement | null>(null);
  const [bikeData, setBikeData] = useState<IndoorBikeData | null>(null);
  const [busy, setBusy] = useState(false);
  const release = useRef<(() => void) | null>(null);

  const detach = useCallback(() => {
    release.current?.();
    release.current = null;
    setTrainer(null);
    setSource(null);
    setConnection('disconnected');
    setMeasurement(null);
    setBikeData(null);
  }, []);

  const attach = useCallback(
    (next: Trainer, nextSource: 'bluetooth' | 'simulated', alsoRelease?: () => void) => {
      const unsubscribe = [
        next.onMeasurement(setMeasurement),
        next.onConnectionChange((state) => {
          setConnection(state);
          log(`${next.name}: ${state}`);
        }),
      ];
      if (next instanceof FtmsTrainer) {
        unsubscribe.push(
          next.onBikeData(setBikeData),
          next.onStatus((status) => log(`${next.name}: ${describeStatus(status)}`)),
        );
      }
      release.current = () => {
        for (const off of unsubscribe) off();
        alsoRelease?.();
        void next.disconnect();
      };
      setTrainer(next);
      setSource(nextSource);
      setConnection(next.connectionState);
    },
    [log],
  );

  const connectBluetooth = useCallback(async () => {
    setBusy(true);
    try {
      const link = await requestDevice('trainer');
      detach();
      const next = new FtmsTrainer(link);
      attach(next, 'bluetooth');
      await next.connect();
    } catch (error) {
      if (!isChooserCancelled(error)) {
        log(`Could not connect: ${error instanceof Error ? error.message : String(error)}`);
        detach();
      }
    } finally {
      setBusy(false);
    }
  }, [attach, detach, log]);

  const connectSimulated = useCallback(() => {
    detach();
    const next = new SimulatedTrainer({
      rider: gradientRider({ flatPowerW: 180 }),
      heartRateBpm: 135,
    });
    const timer = setInterval(() => next.step(SIMULATION_STEP_S), SIMULATION_STEP_S * 1000);
    attach(next, 'simulated', () => clearInterval(timer));
    log('Simulated trainer: connected');
  }, [attach, detach, log]);

  const disconnect = useCallback(() => {
    if (release.current) log('Disconnected');
    detach();
  }, [detach, log]);

  // Let go of the device when the page goes away.
  useEffect(() => () => release.current?.(), []);

  return {
    trainer,
    source,
    connection,
    measurement,
    bikeData,
    busy,
    connectBluetooth,
    connectSimulated,
    disconnect,
  };
}

function describeStatus(status: MachineStatus): string {
  switch (status.kind) {
    case 'reset':
      return 'trainer was reset';
    case 'stoppedOrPausedByUser':
      return `${status.action === 'pause' ? 'paused' : 'stopped'} at the trainer`;
    case 'stoppedBySafetyKey':
      return 'stopped by safety key';
    case 'startedOrResumedByUser':
      return 'started at the trainer';
    case 'targetPowerChanged':
      return `target power is now ${status.powerW} W`;
    case 'simulationParametersChanged':
      return `gradient is now ${(status.parameters.grade * 100).toFixed(1)} %`;
    case 'spinDownStatus':
      return `spin-down status ${status.value}`;
    case 'controlPermissionLost':
      return 'control was taken away; it is requested again with the next change';
    case 'other':
      return `status 0x${status.opCode.toString(16).padStart(2, '0')}`;
  }
}
