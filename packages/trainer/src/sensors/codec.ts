/**
 * Byte-level decoding for standalone sensors: Heart Rate Measurement (0x2A37) and Cycling Power
 * Measurement (0x2A63). Layouts are from the Bluetooth GATT Specification Supplement.
 */

/** Heart rate in beats per minute. Bit 0 of the flags selects an 8- or 16-bit value. */
export function parseHeartRateMeasurement(view: DataView): number {
  if (view.byteLength < 2) throw new RangeError('Heart Rate Measurement needs at least 2 bytes');
  const sixteenBit = (view.getUint8(0) & 0x01) !== 0;
  if (!sixteenBit) return view.getUint8(1);
  if (view.byteLength < 3) throw new RangeError('16-bit Heart Rate Measurement needs 3 bytes');
  return view.getUint16(1, true);
}

export function encodeHeartRateMeasurement(bpm: number): Uint8Array<ArrayBuffer> {
  if (bpm <= 255) return Uint8Array.of(0x00, bpm);
  return Uint8Array.of(0x01, bpm & 0xff, bpm >> 8);
}

export interface CrankRevolutionData {
  /** Cumulative crank revolutions, wrapping at 65536. */
  revolutions: number;
  /** Time of the last crank event in 1/1024 s, wrapping at 65536 (every 64 s). */
  eventTime: number;
}

export interface CyclingPowerMeasurement {
  powerW: number;
  crank?: CrankRevolutionData;
}

const POWER_FLAG = {
  pedalPowerBalance: 1 << 0,
  accumulatedTorque: 1 << 2,
  wheelRevolutionData: 1 << 4,
  crankRevolutionData: 1 << 5,
} as const;

export function parseCyclingPowerMeasurement(view: DataView): CyclingPowerMeasurement {
  if (view.byteLength < 4) throw new RangeError('Cycling Power Measurement needs 4 bytes');
  const flags = view.getUint16(0, true);
  const measurement: CyclingPowerMeasurement = { powerW: view.getInt16(2, true) };

  // Fields before the crank data, in the order they appear.
  let offset = 4;
  if (flags & POWER_FLAG.pedalPowerBalance) offset += 1;
  if (flags & POWER_FLAG.accumulatedTorque) offset += 2;
  if (flags & POWER_FLAG.wheelRevolutionData) offset += 6;
  if (flags & POWER_FLAG.crankRevolutionData) {
    if (view.byteLength < offset + 4) {
      throw new RangeError('Cycling Power Measurement is too short for its crank data');
    }
    measurement.crank = {
      revolutions: view.getUint16(offset, true),
      eventTime: view.getUint16(offset + 2, true),
    };
  }
  return measurement;
}

export function encodeCyclingPowerMeasurement(
  measurement: CyclingPowerMeasurement,
): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(measurement.crank ? 8 : 4);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, measurement.crank ? POWER_FLAG.crankRevolutionData : 0, true);
  view.setInt16(2, Math.round(measurement.powerW), true);
  if (measurement.crank) {
    view.setUint16(4, measurement.crank.revolutions & 0xffff, true);
    view.setUint16(6, measurement.crank.eventTime & 0xffff, true);
  }
  return bytes;
}

/**
 * Turns successive crank revolution readings into a cadence.
 *
 * A power meter reports a running revolution count and the time of the last revolution, not a
 * cadence. Between two packets with a new revolution the cadence is the difference in count over
 * the difference in time. When the rider stops, no new revolution arrives and packets repeat;
 * after a few repeats the cadence is taken to be zero.
 */
export class CrankCadence {
  static readonly #STALE_AFTER_REPEATS = 3;

  #previous: CrankRevolutionData | null = null;
  #cadenceRpm: number | null = null;
  #repeats = 0;

  /** Feed the next reading and get the current cadence, or null before it is known. */
  update(crank: CrankRevolutionData): number | null {
    const previous = this.#previous;
    this.#previous = crank;
    if (!previous) return null;

    const revolutions = (crank.revolutions - previous.revolutions) & 0xffff;
    const ticks = (crank.eventTime - previous.eventTime) & 0xffff;
    if (revolutions === 0 || ticks === 0) {
      this.#repeats++;
      if (this.#repeats >= CrankCadence.#STALE_AFTER_REPEATS) this.#cadenceRpm = 0;
      return this.#cadenceRpm;
    }
    this.#repeats = 0;
    this.#cadenceRpm = (revolutions * 60 * 1024) / ticks;
    return this.#cadenceRpm;
  }
}
