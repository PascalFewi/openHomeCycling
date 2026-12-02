/** A reading from a trainer or sensor. Fields a device does not report are null. */
export interface TrainerMeasurement {
  powerW: number;
  cadenceRpm: number | null;
  heartRateBpm: number | null;
}

/**
 * What the app needs from a controllable trainer, real or simulated.
 *
 * Connection handling is not part of this interface yet; it is added with the Bluetooth
 * transport in milestone 2.
 */
export interface Trainer {
  readonly name: string;

  /** Subscribe to readings. Returns a function that unsubscribes. */
  onMeasurement(listener: (measurement: TrainerMeasurement) => void): () => void;

  /**
   * Simulation mode: resistance follows the road. `grade` is a fraction (0.08 = 8 %).
   * Leaves ERG mode.
   */
  setGrade(grade: number): Promise<void>;

  /** ERG mode: the trainer holds this power whatever the cadence. Leaves simulation mode. */
  setTargetPower(powerW: number): Promise<void>;
}
