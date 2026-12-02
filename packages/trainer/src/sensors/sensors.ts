import { GattDevice } from '../device.ts';
import { Uuid } from '../gatt.ts';
import { CrankCadence, parseCyclingPowerMeasurement, parseHeartRateMeasurement } from './codec.ts';

/** A heart-rate strap or watch broadcasting the standard Heart Rate Service. */
export class HeartRateMonitor extends GattDevice {
  readonly #listeners = new Set<(bpm: number | null) => void>();

  /** Heart rate in beats per minute, or null when the connection is lost. */
  onHeartRate(listener: (bpm: number | null) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  protected override async initialize(): Promise<void> {
    await this.link.subscribe(Uuid.heartRateService, Uuid.heartRateMeasurement, (value) => {
      let bpm: number;
      try {
        bpm = parseHeartRateMeasurement(value);
      } catch {
        return;
      }
      this.#emit(bpm);
    });
  }

  protected override onLinkLost(): void {
    this.#emit(null);
  }

  #emit(bpm: number | null): void {
    for (const listener of this.#listeners) listener(bpm);
  }
}

export interface PowerMeterReading {
  powerW: number;
  /** Null until two crank readings have arrived, or if the meter reports no crank data. */
  cadenceRpm: number | null;
}

/**
 * A standalone power meter (pedals, crank or hub) on the Cycling Power Service. It measures but
 * cannot change resistance, so it suits a non-smart trainer.
 */
export class PowerMeter extends GattDevice {
  readonly #listeners = new Set<(reading: PowerMeterReading) => void>();
  #cadence = new CrankCadence();

  onReading(listener: (reading: PowerMeterReading) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  protected override async initialize(): Promise<void> {
    this.#cadence = new CrankCadence();
    await this.link.subscribe(Uuid.cyclingPowerService, Uuid.cyclingPowerMeasurement, (value) => {
      let measurement;
      try {
        measurement = parseCyclingPowerMeasurement(value);
      } catch {
        return;
      }
      const cadenceRpm = measurement.crank ? this.#cadence.update(measurement.crank) : null;
      this.#emit({ powerW: Math.max(0, measurement.powerW), cadenceRpm });
    });
  }

  protected override onLinkLost(): void {
    this.#emit({ powerW: 0, cadenceRpm: null });
  }

  #emit(reading: PowerMeterReading): void {
    for (const listener of this.#listeners) listener(reading);
  }
}
