import { describe, expect, test } from 'vitest';
import {
  encodeControlPointResponse,
  encodeIndoorBikeData,
  encodeRequestControl,
  encodeReset,
  encodeSetIndoorBikeSimulation,
  encodeSetTargetPower,
  encodeStartOrResume,
  encodeStopOrPause,
  encodeSupportedPowerRange,
  type IndoorBikeData,
  parseControlPointResponse,
  parseFitnessMachineFeature,
  parseIndoorBikeData,
  parseMachineStatus,
  parseSimulationParameters,
  parseSupportedPowerRange,
} from './codec.ts';

/** Build a DataView from bytes written out by hand, independent of the encoders under test. */
const view = (...bytes: number[]) => new DataView(Uint8Array.from(bytes).buffer);
const viewOf = (bytes: Uint8Array<ArrayBuffer>) => new DataView(bytes.buffer);

describe('parseIndoorBikeData', () => {
  test('speed, cadence and power, the usual trainer packet', () => {
    // flags 0x0044: cadence (bit 2) and power (bit 6); bit 0 clear means speed is present
    const data = parseIndoorBikeData(
      view(
        0x44,
        0x00,
        /* 30.00 km/h */ 0xb8,
        0x0b,
        /* 90 rpm */ 0xb4,
        0x00,
        /* 250 W */ 0xfa,
        0x00,
      ),
    );
    expect(data).toEqual({ speedKph: 30, cadenceRpm: 90, powerW: 250 });
  });

  test('"more data" flag means no speed field', () => {
    // flags 0x0041: more data (bit 0) and power (bit 6)
    expect(parseIndoorBikeData(view(0x41, 0x00, 0x2c, 0x01))).toEqual({ powerW: 300 });
  });

  test('half-rpm cadence resolution and negative power', () => {
    const data = parseIndoorBikeData(view(0x44, 0x00, 0x00, 0x00, 0xab, 0x00, 0xf6, 0xff));
    expect(data.cadenceRpm).toBe(85.5);
    expect(data.powerW).toBe(-10);
  });

  describe('resistance level size', () => {
    // flags 0x0064: cadence, resistance level (bit 5) and power
    const before = [0x64, 0x00, 0xb8, 0x0b, 0xb4, 0x00];
    const power = [0xfa, 0x00];

    test('two-byte resistance level, as in the original definition', () => {
      const data = parseIndoorBikeData(view(...before, 0x0a, 0x00, ...power));
      expect(data).toMatchObject({ resistanceLevel: 10, powerW: 250, cadenceRpm: 90 });
    });

    test('one-byte resistance level, as in the current supplement', () => {
      const data = parseIndoorBikeData(view(...before, 0x0a, ...power));
      expect(data).toMatchObject({ resistanceLevel: 10, powerW: 250, cadenceRpm: 90 });
    });

    test('negative two-byte resistance level', () => {
      const data = parseIndoorBikeData(view(...before, 0xfe, 0xff, ...power));
      expect(data).toMatchObject({ resistanceLevel: -2, powerW: 250 });
    });
  });

  test('every field', () => {
    const data = parseIndoorBikeData(
      view(
        ...[0xfe, 0x1f], // all of bits 1 to 12, speed present
        ...[0xb8, 0x0b], // speed 30.00
        ...[0xc4, 0x09], // average speed 25.00
        ...[0xb4, 0x00], // cadence 90
        ...[0xb0, 0x00], // average cadence 88
        ...[0x40, 0xe2, 0x01], // total distance 123 456 m (0x01E240)
        ...[0x0a, 0x00], // resistance level 10
        ...[0xfa, 0x00], // power 250
        ...[0xf0, 0x00], // average power 240
        ...[0x90, 0x01], // total energy 400 kcal
        ...[0x84, 0x03], // 900 kcal/h
        0x0f, // 15 kcal/min
        0x96, // heart rate 150
        0x7d, // 12.5 MET
        ...[0x10, 0x0e], // elapsed 3600 s
        ...[0x58, 0x02], // remaining 600 s
      ),
    );
    expect(data).toEqual({
      speedKph: 30,
      averageSpeedKph: 25,
      cadenceRpm: 90,
      averageCadenceRpm: 88,
      totalDistanceM: 123_456,
      resistanceLevel: 10,
      powerW: 250,
      averagePowerW: 240,
      totalEnergyKcal: 400,
      energyPerHourKcal: 900,
      energyPerMinuteKcal: 15,
      heartRateBpm: 150,
      metabolicEquivalent: 12.5,
      elapsedTimeS: 3600,
      remainingTimeS: 600,
    } satisfies IndoorBikeData);
  });

  test('"data not available" energy values are left out', () => {
    // flags 0x0101: more data, expended energy
    const data = parseIndoorBikeData(view(0x01, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff));
    expect(data).toEqual({});
  });

  test('rejects a packet shorter than its flags require', () => {
    expect(() => parseIndoorBikeData(view(0x44, 0x00, 0xb8, 0x0b))).toThrow(RangeError);
    expect(() => parseIndoorBikeData(view(0x44))).toThrow(RangeError);
  });

  test('ignores trailing bytes', () => {
    expect(parseIndoorBikeData(view(0x41, 0x00, 0x2c, 0x01, 0x99, 0x99)).powerW).toBe(300);
  });

  test.each<[string, IndoorBikeData, 1 | 2]>([
    ['typical', { speedKph: 31.25, cadenceRpm: 92.5, powerW: 213 }, 2],
    ['with one-byte resistance', { speedKph: 20, resistanceLevel: 7, powerW: 180 }, 1],
    ['with two-byte resistance', { speedKph: 20, resistanceLevel: -3, powerW: 180 }, 2],
    ['without speed', { powerW: 150, heartRateBpm: 133 }, 2],
    ['long distance', { speedKph: 0, totalDistanceM: 1_234_567, elapsedTimeS: 7200 }, 2],
  ])('round trip through the encoder: %s', (_label, data, resistanceBytes) => {
    const bytes = encodeIndoorBikeData(data, { resistanceBytes });
    expect(parseIndoorBikeData(viewOf(bytes))).toEqual(data);
  });
});

describe('parseFitnessMachineFeature', () => {
  test('reads the bits a trainer app cares about', () => {
    // machine features 0x00004402: cadence (1), heart rate (10), power measurement (14)
    // target settings  0x0000A00C: resistance (2), power (3), simulation (13), spin down (15)
    const feature = parseFitnessMachineFeature(
      view(0x02, 0x44, 0x00, 0x00, 0x0c, 0xa0, 0x00, 0x00),
    );
    expect(feature).toEqual({
      machineFeatures: 0x4402,
      targetSettingFeatures: 0xa00c,
      cadence: true,
      heartRate: true,
      powerMeasurement: true,
      resistanceTarget: true,
      powerTarget: true,
      indoorBikeSimulation: true,
      spinDown: true,
    });
  });

  test('a trainer without control features', () => {
    const feature = parseFitnessMachineFeature(view(0x00, 0x40, 0, 0, 0, 0, 0, 0));
    expect(feature).toMatchObject({
      powerMeasurement: true,
      cadence: false,
      powerTarget: false,
      indoorBikeSimulation: false,
    });
  });

  test('rejects a short value', () => {
    expect(() => parseFitnessMachineFeature(view(0, 0, 0, 0))).toThrow(RangeError);
  });
});

describe('supported power range', () => {
  test('parses minimum, maximum and increment', () => {
    // 0 W to 2000 W (0x07D0) in steps of 5 W
    expect(parseSupportedPowerRange(view(0x00, 0x00, 0xd0, 0x07, 0x05, 0x00))).toEqual({
      minW: 0,
      maxW: 2000,
      incrementW: 5,
    });
  });

  test('round trip', () => {
    const range = { minW: 25, maxW: 1500, incrementW: 1 };
    expect(parseSupportedPowerRange(viewOf(encodeSupportedPowerRange(range)))).toEqual(range);
  });

  test('rejects a short value', () => {
    expect(() => parseSupportedPowerRange(view(0, 0))).toThrow(RangeError);
  });
});

describe('control point commands', () => {
  test('commands without parameters are a single op code', () => {
    expect([...encodeRequestControl()]).toEqual([0x00]);
    expect([...encodeReset()]).toEqual([0x01]);
    expect([...encodeStartOrResume()]).toEqual([0x07]);
  });

  test('stop and pause', () => {
    expect([...encodeStopOrPause('stop')]).toEqual([0x08, 0x01]);
    expect([...encodeStopOrPause('pause')]).toEqual([0x08, 0x02]);
  });

  test('target power is sint16 watts', () => {
    expect([...encodeSetTargetPower(250)]).toEqual([0x05, 0xfa, 0x00]);
    expect([...encodeSetTargetPower(199.6)]).toEqual([0x05, 0xc8, 0x00]);
    expect([...encodeSetTargetPower(1e9)]).toEqual([0x05, 0xff, 0x7f]);
  });

  test('simulation parameters: 5 % climb', () => {
    const bytes = encodeSetIndoorBikeSimulation({
      windSpeedMps: 0,
      grade: 0.05,
      crr: 0.004,
      windResistanceKgPerM: 0.51,
    });
    // wind 0; grade 5.00 % = 500 = 0x01F4; Crr 0.0040 = 40; Cw 0.51 = 51
    expect([...bytes]).toEqual([0x11, 0x00, 0x00, 0xf4, 0x01, 0x28, 0x33]);
  });

  test('simulation parameters: descent with a headwind', () => {
    const bytes = encodeSetIndoorBikeSimulation({
      windSpeedMps: 2.5,
      grade: -0.035,
      crr: 0.0033,
      windResistanceKgPerM: 0.2,
    });
    // wind 2.500 m/s = 2500 = 0x09C4; grade -3.50 % = -350 = 0xFEA2; Crr 33; Cw 20
    expect([...bytes]).toEqual([0x11, 0xc4, 0x09, 0xa2, 0xfe, 0x21, 0x14]);
  });

  test('simulation parameters are clamped to their fields', () => {
    const bytes = encodeSetIndoorBikeSimulation({
      windSpeedMps: 0,
      grade: 9,
      crr: 1,
      windResistanceKgPerM: -1,
    });
    expect([...bytes]).toEqual([0x11, 0x00, 0x00, 0xff, 0x7f, 0xff, 0x00]);
  });

  test('simulation parameters round trip', () => {
    const parameters = {
      windSpeedMps: -1.25,
      grade: 0.0825,
      crr: 0.005,
      windResistanceKgPerM: 0.3,
    };
    const bytes = encodeSetIndoorBikeSimulation(parameters);
    const parsed = parseSimulationParameters(viewOf(bytes), 1);
    expect(parsed.windSpeedMps).toBeCloseTo(-1.25);
    expect(parsed.grade).toBeCloseTo(0.0825);
    expect(parsed.crr).toBeCloseTo(0.005);
    expect(parsed.windResistanceKgPerM).toBeCloseTo(0.3);
  });
});

describe('parseControlPointResponse', () => {
  test.each([
    [0x01, 'success'],
    [0x02, 'opCodeNotSupported'],
    [0x03, 'invalidParameter'],
    [0x04, 'operationFailed'],
    [0x05, 'controlNotPermitted'],
    [0x7f, 'unknown'],
  ])('result code 0x%s is %s', (resultCode, result) => {
    expect(parseControlPointResponse(view(0x80, 0x11, resultCode))).toEqual({
      requestOpCode: 0x11,
      resultCode,
      result,
    });
  });

  test('is null for anything that is not a response', () => {
    expect(parseControlPointResponse(view(0x11, 0x00, 0x01))).toBeNull();
    expect(parseControlPointResponse(view(0x80, 0x11))).toBeNull();
  });

  test('matches the encoder', () => {
    const bytes = encodeControlPointResponse(0x05, 'controlNotPermitted');
    expect([...bytes]).toEqual([0x80, 0x05, 0x05]);
  });
});

describe('parseMachineStatus', () => {
  test('statuses without parameters', () => {
    expect(parseMachineStatus(view(0x01))).toEqual({ kind: 'reset' });
    expect(parseMachineStatus(view(0x03))).toEqual({ kind: 'stoppedBySafetyKey' });
    expect(parseMachineStatus(view(0x04))).toEqual({ kind: 'startedOrResumedByUser' });
    expect(parseMachineStatus(view(0xff))).toEqual({ kind: 'controlPermissionLost' });
  });

  test('stopped or paused by the user', () => {
    expect(parseMachineStatus(view(0x02, 0x01))).toEqual({
      kind: 'stoppedOrPausedByUser',
      action: 'stop',
    });
    expect(parseMachineStatus(view(0x02, 0x02))).toMatchObject({ action: 'pause' });
    expect(parseMachineStatus(view(0x02))).toMatchObject({ action: 'unknown' });
  });

  test('target power changed', () => {
    expect(parseMachineStatus(view(0x08, 0xfa, 0x00))).toEqual({
      kind: 'targetPowerChanged',
      powerW: 250,
    });
  });

  test('simulation parameters changed', () => {
    const status = parseMachineStatus(view(0x12, 0x00, 0x00, 0xf4, 0x01, 0x28, 0x33));
    expect(status.kind).toBe('simulationParametersChanged');
    if (status.kind !== 'simulationParametersChanged') return;
    expect(status.parameters.grade).toBeCloseTo(0.05);
    expect(status.parameters.crr).toBeCloseTo(0.004);
    expect(status.parameters.windResistanceKgPerM).toBeCloseTo(0.51);
  });

  test('spin down status', () => {
    expect(parseMachineStatus(view(0x14, 0x02))).toEqual({ kind: 'spinDownStatus', value: 2 });
  });

  test('unknown and truncated statuses are reported, not thrown', () => {
    expect(parseMachineStatus(view(0x05, 0x10, 0x27))).toEqual({ kind: 'other', opCode: 0x05 });
    expect(parseMachineStatus(view(0x08))).toEqual({ kind: 'other', opCode: 0x08 });
  });

  test('rejects an empty value', () => {
    expect(() => parseMachineStatus(view())).toThrow(RangeError);
  });
});
