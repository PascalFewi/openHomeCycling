/**
 * Byte-level encoding and decoding for the Bluetooth Fitness Machine Service (FTMS).
 *
 * Sources: Fitness Machine Service specification v1.0.1 (Bluetooth SIG, 2024-10-01) for the
 * control point, status and feature bits, and the GATT Specification Supplement for the
 * Indoor Bike Data and Supported Power Range layouts. Section and table numbers below refer to
 * the service specification. All multi-byte values are little-endian.
 */

// ---------------------------------------------------------------------------------------------
// Indoor Bike Data (0x2AD2), section 4.9
// ---------------------------------------------------------------------------------------------

export interface IndoorBikeData {
  speedKph?: number;
  averageSpeedKph?: number;
  cadenceRpm?: number;
  averageCadenceRpm?: number;
  totalDistanceM?: number;
  resistanceLevel?: number;
  powerW?: number;
  averagePowerW?: number;
  totalEnergyKcal?: number;
  energyPerHourKcal?: number;
  energyPerMinuteKcal?: number;
  heartRateBpm?: number;
  metabolicEquivalent?: number;
  elapsedTimeS?: number;
  remainingTimeS?: number;
}

const BIKE_FLAG = {
  moreData: 1 << 0, // inverted: speed is present when this bit is 0
  averageSpeed: 1 << 1,
  cadence: 1 << 2,
  averageCadence: 1 << 3,
  totalDistance: 1 << 4,
  resistanceLevel: 1 << 5,
  power: 1 << 6,
  averagePower: 1 << 7,
  expendedEnergy: 1 << 8,
  heartRate: 1 << 9,
  metabolicEquivalent: 1 << 10,
  elapsedTime: 1 << 11,
  remainingTime: 1 << 12,
} as const;

/** Size in bytes of every field except Resistance Level, for a given flags value. */
function bikeDataSizeWithoutResistance(flags: number): number {
  let size = 2;
  if (!(flags & BIKE_FLAG.moreData)) size += 2;
  if (flags & BIKE_FLAG.averageSpeed) size += 2;
  if (flags & BIKE_FLAG.cadence) size += 2;
  if (flags & BIKE_FLAG.averageCadence) size += 2;
  if (flags & BIKE_FLAG.totalDistance) size += 3;
  if (flags & BIKE_FLAG.power) size += 2;
  if (flags & BIKE_FLAG.averagePower) size += 2;
  if (flags & BIKE_FLAG.expendedEnergy) size += 5;
  if (flags & BIKE_FLAG.heartRate) size += 1;
  if (flags & BIKE_FLAG.metabolicEquivalent) size += 1;
  if (flags & BIKE_FLAG.elapsedTime) size += 2;
  if (flags & BIKE_FLAG.remainingTime) size += 2;
  return size;
}

/**
 * Decode an Indoor Bike Data notification.
 *
 * Resistance Level is one byte (uint8) in the current GATT Specification Supplement but was two
 * bytes (sint16) in the original 2017 definition that most trainers were built against. Power
 * follows it, so guessing wrong corrupts the power reading. The packet length settles it: only
 * one of the two sizes makes the fields add up.
 *
 * Throws RangeError if the packet is shorter than its flags require.
 */
export function parseIndoorBikeData(view: DataView): IndoorBikeData {
  if (view.byteLength < 2) throw new RangeError('Indoor Bike Data is shorter than its flags');
  const flags = view.getUint16(0, true);
  const base = bikeDataSizeWithoutResistance(flags);

  let resistanceBytes = 0;
  if (flags & BIKE_FLAG.resistanceLevel) {
    resistanceBytes = view.byteLength === base + 1 ? 1 : 2;
  }
  if (view.byteLength < base + resistanceBytes) {
    throw new RangeError(
      `Indoor Bike Data has ${view.byteLength} bytes but its flags (0x${flags.toString(16)}) need ${base + resistanceBytes}`,
    );
  }

  const data: IndoorBikeData = {};
  let offset = 2;
  const u8 = () => view.getUint8(offset++);
  const u16 = () => {
    const value = view.getUint16(offset, true);
    offset += 2;
    return value;
  };
  const s16 = () => {
    const value = view.getInt16(offset, true);
    offset += 2;
    return value;
  };

  if (!(flags & BIKE_FLAG.moreData)) data.speedKph = u16() / 100;
  if (flags & BIKE_FLAG.averageSpeed) data.averageSpeedKph = u16() / 100;
  if (flags & BIKE_FLAG.cadence) data.cadenceRpm = u16() / 2;
  if (flags & BIKE_FLAG.averageCadence) data.averageCadenceRpm = u16() / 2;
  if (flags & BIKE_FLAG.totalDistance) {
    data.totalDistanceM = u16() + (u8() << 16);
  }
  if (flags & BIKE_FLAG.resistanceLevel) {
    data.resistanceLevel = resistanceBytes === 1 ? u8() : s16();
  }
  if (flags & BIKE_FLAG.power) data.powerW = s16();
  if (flags & BIKE_FLAG.averagePower) data.averagePowerW = s16();
  if (flags & BIKE_FLAG.expendedEnergy) {
    // 0xFFFF and 0xFF mean "data not available" (sections 4.9.1.10 to 4.9.1.12).
    const total = u16();
    const perHour = u16();
    const perMinute = u8();
    if (total !== 0xffff) data.totalEnergyKcal = total;
    if (perHour !== 0xffff) data.energyPerHourKcal = perHour;
    if (perMinute !== 0xff) data.energyPerMinuteKcal = perMinute;
  }
  if (flags & BIKE_FLAG.heartRate) data.heartRateBpm = u8();
  if (flags & BIKE_FLAG.metabolicEquivalent) data.metabolicEquivalent = u8() / 10;
  if (flags & BIKE_FLAG.elapsedTime) data.elapsedTimeS = u16();
  if (flags & BIKE_FLAG.remainingTime) data.remainingTimeS = u16();
  return data;
}

/**
 * Encode an Indoor Bike Data packet. Used by the fake device and by tests; the app only reads
 * this characteristic.
 */
export function encodeIndoorBikeData(
  data: IndoorBikeData,
  options: { resistanceBytes?: 1 | 2 } = {},
): Uint8Array<ArrayBuffer> {
  const resistanceBytes = options.resistanceBytes ?? 2;
  const hasEnergy =
    data.totalEnergyKcal !== undefined ||
    data.energyPerHourKcal !== undefined ||
    data.energyPerMinuteKcal !== undefined;

  let flags = 0;
  if (data.speedKph === undefined) flags |= BIKE_FLAG.moreData;
  if (data.averageSpeedKph !== undefined) flags |= BIKE_FLAG.averageSpeed;
  if (data.cadenceRpm !== undefined) flags |= BIKE_FLAG.cadence;
  if (data.averageCadenceRpm !== undefined) flags |= BIKE_FLAG.averageCadence;
  if (data.totalDistanceM !== undefined) flags |= BIKE_FLAG.totalDistance;
  if (data.resistanceLevel !== undefined) flags |= BIKE_FLAG.resistanceLevel;
  if (data.powerW !== undefined) flags |= BIKE_FLAG.power;
  if (data.averagePowerW !== undefined) flags |= BIKE_FLAG.averagePower;
  if (hasEnergy) flags |= BIKE_FLAG.expendedEnergy;
  if (data.heartRateBpm !== undefined) flags |= BIKE_FLAG.heartRate;
  if (data.metabolicEquivalent !== undefined) flags |= BIKE_FLAG.metabolicEquivalent;
  if (data.elapsedTimeS !== undefined) flags |= BIKE_FLAG.elapsedTime;
  if (data.remainingTimeS !== undefined) flags |= BIKE_FLAG.remainingTime;

  const size =
    bikeDataSizeWithoutResistance(flags) +
    (data.resistanceLevel !== undefined ? resistanceBytes : 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  const u8 = (value: number) => view.setUint8(offset++, value);
  const u16 = (value: number) => {
    view.setUint16(offset, value, true);
    offset += 2;
  };
  const s16 = (value: number) => {
    view.setInt16(offset, value, true);
    offset += 2;
  };

  u16(flags);
  if (data.speedKph !== undefined) u16(Math.round(data.speedKph * 100));
  if (data.averageSpeedKph !== undefined) u16(Math.round(data.averageSpeedKph * 100));
  if (data.cadenceRpm !== undefined) u16(Math.round(data.cadenceRpm * 2));
  if (data.averageCadenceRpm !== undefined) u16(Math.round(data.averageCadenceRpm * 2));
  if (data.totalDistanceM !== undefined) {
    u16(data.totalDistanceM & 0xffff);
    u8((data.totalDistanceM >> 16) & 0xff);
  }
  if (data.resistanceLevel !== undefined) {
    if (resistanceBytes === 1) u8(data.resistanceLevel);
    else s16(data.resistanceLevel);
  }
  if (data.powerW !== undefined) s16(Math.round(data.powerW));
  if (data.averagePowerW !== undefined) s16(Math.round(data.averagePowerW));
  if (hasEnergy) {
    u16(data.totalEnergyKcal ?? 0xffff);
    u16(data.energyPerHourKcal ?? 0xffff);
    u8(data.energyPerMinuteKcal ?? 0xff);
  }
  if (data.heartRateBpm !== undefined) u8(data.heartRateBpm);
  if (data.metabolicEquivalent !== undefined) u8(Math.round(data.metabolicEquivalent * 10));
  if (data.elapsedTimeS !== undefined) u16(data.elapsedTimeS);
  if (data.remainingTimeS !== undefined) u16(data.remainingTimeS);
  return bytes;
}

// ---------------------------------------------------------------------------------------------
// Fitness Machine Feature (0x2ACC), section 4.3
// ---------------------------------------------------------------------------------------------

export interface FitnessMachineFeature {
  /** Raw Fitness Machine Features bit field (table 4.3). */
  machineFeatures: number;
  /** Raw Target Setting Features bit field (table 4.4). */
  targetSettingFeatures: number;
  cadence: boolean;
  heartRate: boolean;
  powerMeasurement: boolean;
  /** Resistance Target Setting: fixed resistance levels. */
  resistanceTarget: boolean;
  /** Power Target Setting: ERG mode. */
  powerTarget: boolean;
  /** Indoor Bike Simulation Parameters: gradient simulation. */
  indoorBikeSimulation: boolean;
  spinDown: boolean;
}

export function parseFitnessMachineFeature(view: DataView): FitnessMachineFeature {
  if (view.byteLength < 8) throw new RangeError('Fitness Machine Feature needs 8 bytes');
  const machineFeatures = view.getUint32(0, true);
  const targetSettingFeatures = view.getUint32(4, true);
  const machine = (bit: number) => (machineFeatures & (1 << bit)) !== 0;
  const target = (bit: number) => (targetSettingFeatures & (1 << bit)) !== 0;
  return {
    machineFeatures,
    targetSettingFeatures,
    cadence: machine(1),
    heartRate: machine(10),
    powerMeasurement: machine(14),
    resistanceTarget: target(2),
    powerTarget: target(3),
    indoorBikeSimulation: target(13),
    spinDown: target(15),
  };
}

export function encodeFitnessMachineFeature(
  machineFeatures: number,
  targetSettingFeatures: number,
): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(8);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, machineFeatures, true);
  view.setUint32(4, targetSettingFeatures, true);
  return bytes;
}

// ---------------------------------------------------------------------------------------------
// Supported Power Range (0x2AD8), section 4.14
// ---------------------------------------------------------------------------------------------

export interface PowerRange {
  minW: number;
  maxW: number;
  incrementW: number;
}

export function parseSupportedPowerRange(view: DataView): PowerRange {
  if (view.byteLength < 6) throw new RangeError('Supported Power Range needs 6 bytes');
  return {
    minW: view.getInt16(0, true),
    maxW: view.getInt16(2, true),
    incrementW: view.getUint16(4, true),
  };
}

export function encodeSupportedPowerRange(range: PowerRange): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(6);
  const view = new DataView(bytes.buffer);
  view.setInt16(0, range.minW, true);
  view.setInt16(2, range.maxW, true);
  view.setUint16(4, range.incrementW, true);
  return bytes;
}

// ---------------------------------------------------------------------------------------------
// Fitness Machine Control Point (0x2AD9), section 4.16
// ---------------------------------------------------------------------------------------------

/** Op codes from table 4.15. Only the ones this project uses. */
export const ControlOp = {
  requestControl: 0x00,
  reset: 0x01,
  setTargetPower: 0x05,
  startOrResume: 0x07,
  stopOrPause: 0x08,
  setIndoorBikeSimulation: 0x11,
  responseCode: 0x80,
} as const;

export function encodeRequestControl(): Uint8Array<ArrayBuffer> {
  return Uint8Array.of(ControlOp.requestControl);
}

export function encodeReset(): Uint8Array<ArrayBuffer> {
  return Uint8Array.of(ControlOp.reset);
}

export function encodeStartOrResume(): Uint8Array<ArrayBuffer> {
  return Uint8Array.of(ControlOp.startOrResume);
}

/** Table 4.16: 0x01 stops the training session, 0x02 pauses it. */
export function encodeStopOrPause(action: 'stop' | 'pause'): Uint8Array<ArrayBuffer> {
  return Uint8Array.of(ControlOp.stopOrPause, action === 'stop' ? 0x01 : 0x02);
}

/** Target power as sint16 watts, resolution 1 W. */
export function encodeSetTargetPower(powerW: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(3);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, ControlOp.setTargetPower);
  view.setInt16(1, clampRound(powerW, -32768, 32767), true);
  return bytes;
}

export interface SimulationParameters {
  /** Headwind positive, in m/s. */
  windSpeedMps: number;
  /** Grade as a fraction: 0.08 is an 8 % climb. */
  grade: number;
  /** Coefficient of rolling resistance. */
  crr: number;
  /** Wind resistance coefficient in kg/m: half of air density times drag area. */
  windResistanceKgPerM: number;
}

/**
 * Table 4.20: wind speed sint16 at 0.001 m/s, grade sint16 at 0.01 %, Crr uint8 at 0.0001,
 * Cw uint8 at 0.01 kg/m. Values outside a field's range are clamped.
 */
export function encodeSetIndoorBikeSimulation(
  parameters: SimulationParameters,
): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(7);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, ControlOp.setIndoorBikeSimulation);
  view.setInt16(1, clampRound(parameters.windSpeedMps * 1000, -32768, 32767), true);
  view.setInt16(3, clampRound(parameters.grade * 100 * 100, -32768, 32767), true);
  view.setUint8(5, clampRound(parameters.crr * 10_000, 0, 255));
  view.setUint8(6, clampRound(parameters.windResistanceKgPerM * 100, 0, 255));
  return bytes;
}

export function parseSimulationParameters(view: DataView, offset = 0): SimulationParameters {
  if (view.byteLength < offset + 6) throw new RangeError('Simulation parameters need 6 bytes');
  return {
    windSpeedMps: view.getInt16(offset, true) / 1000,
    grade: view.getInt16(offset + 2, true) / 10_000,
    crr: view.getUint8(offset + 4) / 10_000,
    windResistanceKgPerM: view.getUint8(offset + 5) / 100,
  };
}

/** Result codes from table 4.24. */
export type ControlResult =
  | 'success'
  | 'opCodeNotSupported'
  | 'invalidParameter'
  | 'operationFailed'
  | 'controlNotPermitted'
  | 'unknown';

const CONTROL_RESULTS: Record<number, ControlResult> = {
  0x01: 'success',
  0x02: 'opCodeNotSupported',
  0x03: 'invalidParameter',
  0x04: 'operationFailed',
  0x05: 'controlNotPermitted',
};

export interface ControlPointResponse {
  requestOpCode: number;
  resultCode: number;
  result: ControlResult;
}

/**
 * Decode a control point indication (table 4.23). Returns null if the value is not a response,
 * which a well-behaved trainer never sends but a parser must not choke on.
 */
export function parseControlPointResponse(view: DataView): ControlPointResponse | null {
  if (view.byteLength < 3 || view.getUint8(0) !== ControlOp.responseCode) return null;
  const resultCode = view.getUint8(2);
  return {
    requestOpCode: view.getUint8(1),
    resultCode,
    result: CONTROL_RESULTS[resultCode] ?? 'unknown',
  };
}

export function encodeControlPointResponse(
  requestOpCode: number,
  result: Exclude<ControlResult, 'unknown'>,
): Uint8Array<ArrayBuffer> {
  const entry = Object.entries(CONTROL_RESULTS).find(([, name]) => name === result);
  return Uint8Array.of(ControlOp.responseCode, requestOpCode, Number(entry![0]));
}

// ---------------------------------------------------------------------------------------------
// Fitness Machine Status (0x2ADA), section 4.17, table 4.26
// ---------------------------------------------------------------------------------------------

export type MachineStatus =
  | { kind: 'reset' }
  | { kind: 'stoppedOrPausedByUser'; action: 'stop' | 'pause' | 'unknown' }
  | { kind: 'stoppedBySafetyKey' }
  | { kind: 'startedOrResumedByUser' }
  | { kind: 'targetPowerChanged'; powerW: number }
  | { kind: 'simulationParametersChanged'; parameters: SimulationParameters }
  | { kind: 'spinDownStatus'; value: number }
  | { kind: 'controlPermissionLost' }
  | { kind: 'other'; opCode: number };

export const StatusOp = {
  reset: 0x01,
  stoppedOrPausedByUser: 0x02,
  stoppedBySafetyKey: 0x03,
  startedOrResumedByUser: 0x04,
  targetPowerChanged: 0x08,
  simulationParametersChanged: 0x12,
  spinDownStatus: 0x14,
  controlPermissionLost: 0xff,
} as const;

/** Decode a status notification. Unknown or truncated statuses come back as `other`. */
export function parseMachineStatus(view: DataView): MachineStatus {
  if (view.byteLength < 1) throw new RangeError('Fitness Machine Status is empty');
  const opCode = view.getUint8(0);
  const parameterBytes = view.byteLength - 1;
  switch (opCode) {
    case StatusOp.reset:
      return { kind: 'reset' };
    case StatusOp.stoppedOrPausedByUser: {
      const value = parameterBytes >= 1 ? view.getUint8(1) : 0;
      return {
        kind: 'stoppedOrPausedByUser',
        action: value === 0x01 ? 'stop' : value === 0x02 ? 'pause' : 'unknown',
      };
    }
    case StatusOp.stoppedBySafetyKey:
      return { kind: 'stoppedBySafetyKey' };
    case StatusOp.startedOrResumedByUser:
      return { kind: 'startedOrResumedByUser' };
    case StatusOp.targetPowerChanged:
      if (parameterBytes >= 2)
        return { kind: 'targetPowerChanged', powerW: view.getInt16(1, true) };
      break;
    case StatusOp.simulationParametersChanged:
      if (parameterBytes >= 6) {
        return {
          kind: 'simulationParametersChanged',
          parameters: parseSimulationParameters(view, 1),
        };
      }
      break;
    case StatusOp.spinDownStatus:
      if (parameterBytes >= 1) return { kind: 'spinDownStatus', value: view.getUint8(1) };
      break;
    case StatusOp.controlPermissionLost:
      return { kind: 'controlPermissionLost' };
  }
  return { kind: 'other', opCode };
}

function clampRound(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(min, Math.min(max, Math.round(value)));
}
