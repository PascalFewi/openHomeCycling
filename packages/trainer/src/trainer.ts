import type { PowerRange } from './ftms/codec.ts';

/** A reading from a trainer or sensor. Fields a device does not report are null. */
export interface TrainerMeasurement {
  powerW: number;
  cadenceRpm: number | null;
  heartRateBpm: number | null;
}

/**
 * - `disconnected`: not connected and not trying to be.
 * - `connecting`: first connection in progress.
 * - `connected`: ready for use.
 * - `reconnecting`: the connection dropped and is being re-established automatically.
 */
export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface TrainerCapabilities {
  /** Resistance can follow a road gradient. */
  simulation: boolean;
  /** The trainer can hold a target power (ERG mode). */
  erg: boolean;
  /** Limits for ERG targets, if the trainer reports them. */
  powerRange: PowerRange | null;
}

/** What the app needs from a controllable trainer, real or simulated. */
export interface Trainer {
  readonly name: string;
  readonly connectionState: ConnectionState;
  /** Known once connected. Before that, everything is reported as unsupported. */
  readonly capabilities: TrainerCapabilities;

  /** Subscribe to readings. Returns a function that unsubscribes. */
  onMeasurement(listener: (measurement: TrainerMeasurement) => void): () => void;

  /** Subscribe to connection changes. Returns a function that unsubscribes. */
  onConnectionChange(listener: (state: ConnectionState) => void): () => void;

  /**
   * Simulation mode: resistance follows the road. `grade` is a fraction (0.08 = 8 %).
   * Leaves ERG mode. While reconnecting, the value is remembered and applied afterwards.
   */
  setGrade(grade: number): Promise<void>;

  /**
   * ERG mode: the trainer holds this power whatever the cadence. Leaves simulation mode.
   * While reconnecting, the value is remembered and applied afterwards.
   */
  setTargetPower(powerW: number): Promise<void>;

  /** End the connection and stop any automatic reconnection. */
  disconnect(): Promise<void>;
}

export const NO_CAPABILITIES: TrainerCapabilities = Object.freeze({
  simulation: false,
  erg: false,
  powerRange: null,
});
