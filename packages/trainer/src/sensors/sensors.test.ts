import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Uuid } from '../gatt.ts';
import { FakeGattLink } from '../testing/index.ts';
import {
  CrankCadence,
  encodeCyclingPowerMeasurement,
  encodeHeartRateMeasurement,
  parseCyclingPowerMeasurement,
  parseHeartRateMeasurement,
} from './codec.ts';
import { HeartRateMonitor, PowerMeter, type PowerMeterReading } from './sensors.ts';

const view = (...bytes: number[]) => new DataView(Uint8Array.from(bytes).buffer);

describe('parseHeartRateMeasurement', () => {
  test('8-bit value', () => {
    expect(parseHeartRateMeasurement(view(0x00, 0x8c))).toBe(140);
  });

  test('8-bit value with contact bits and RR intervals following', () => {
    expect(parseHeartRateMeasurement(view(0x16, 0x8c, 0x00, 0x03, 0x10, 0x03))).toBe(140);
  });

  test('16-bit value', () => {
    expect(parseHeartRateMeasurement(view(0x01, 0x2c, 0x01))).toBe(300);
  });

  test('rejects short values', () => {
    expect(() => parseHeartRateMeasurement(view(0x00))).toThrow(RangeError);
    expect(() => parseHeartRateMeasurement(view(0x01, 0x2c))).toThrow(RangeError);
  });
});

describe('parseCyclingPowerMeasurement', () => {
  test('power only', () => {
    expect(parseCyclingPowerMeasurement(view(0x00, 0x00, 0xfa, 0x00))).toEqual({ powerW: 250 });
  });

  test('crank data directly after power', () => {
    // flags 0x0020: crank revolution data
    const measurement = parseCyclingPowerMeasurement(
      view(0x20, 0x00, 0xfa, 0x00, /* 1000 revs */ 0xe8, 0x03, /* time 2048 */ 0x00, 0x08),
    );
    expect(measurement).toEqual({ powerW: 250, crank: { revolutions: 1000, eventTime: 2048 } });
  });

  test('crank data after balance, torque and wheel data', () => {
    // flags 0x0035: pedal balance (1 byte), torque (2), wheel data (6), crank data
    const measurement = parseCyclingPowerMeasurement(
      view(
        ...[0x35, 0x00, 0xc8, 0x00],
        0x64, // balance
        ...[0x11, 0x22], // torque
        ...[0x01, 0x02, 0x03, 0x04, 0x05, 0x06], // wheel revolutions and time
        ...[0x0a, 0x00, 0x00, 0x04], // crank: 10 revs, time 1024
      ),
    );
    expect(measurement).toEqual({ powerW: 200, crank: { revolutions: 10, eventTime: 1024 } });
  });

  test('rejects short values', () => {
    expect(() => parseCyclingPowerMeasurement(view(0x00, 0x00))).toThrow(RangeError);
    expect(() => parseCyclingPowerMeasurement(view(0x20, 0x00, 0xfa, 0x00, 0x01))).toThrow(
      RangeError,
    );
  });
});

describe('CrankCadence', () => {
  test('is unknown until a second reading', () => {
    expect(new CrankCadence().update({ revolutions: 10, eventTime: 0 })).toBeNull();
  });

  test('90 rpm: three revolutions in two seconds', () => {
    const cadence = new CrankCadence();
    cadence.update({ revolutions: 10, eventTime: 1000 });
    expect(cadence.update({ revolutions: 13, eventTime: 1000 + 2048 })).toBeCloseTo(90);
  });

  test('handles both counters wrapping around', () => {
    const cadence = new CrankCadence();
    cadence.update({ revolutions: 65_535, eventTime: 65_000 });
    // one revolution later, 1024 ticks (1 s) later: 60 rpm
    expect(cadence.update({ revolutions: 0, eventTime: (65_000 + 1024) % 65_536 })).toBeCloseTo(60);
  });

  test('holds the last value briefly, then drops to zero when pedalling stops', () => {
    const cadence = new CrankCadence();
    cadence.update({ revolutions: 10, eventTime: 0 });
    cadence.update({ revolutions: 11, eventTime: 768 }); // 80 rpm
    const same = { revolutions: 11, eventTime: 768 };
    expect(cadence.update(same)).toBeCloseTo(80);
    expect(cadence.update(same)).toBeCloseTo(80);
    expect(cadence.update(same)).toBe(0);
    expect(cadence.update({ revolutions: 12, eventTime: 768 + 1024 })).toBeCloseTo(60);
  });
});

describe('drivers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function heartRateStrap(): FakeGattLink {
    const link = new FakeGattLink('Fake strap');
    link.setValue(Uuid.heartRateService, Uuid.heartRateMeasurement, new Uint8Array(0));
    return link;
  }

  test('HeartRateMonitor reports beats per minute', async () => {
    const link = heartRateStrap();
    const monitor = new HeartRateMonitor(link);
    const seen: (number | null)[] = [];
    monitor.onHeartRate((bpm) => seen.push(bpm));
    await monitor.connect();
    expect(monitor.name).toBe('Fake strap');
    link.notify(Uuid.heartRateService, Uuid.heartRateMeasurement, encodeHeartRateMeasurement(142));
    link.notify(Uuid.heartRateService, Uuid.heartRateMeasurement, Uint8Array.of(0x00)); // malformed
    link.notify(Uuid.heartRateService, Uuid.heartRateMeasurement, encodeHeartRateMeasurement(143));
    expect(seen).toEqual([142, 143]);
  });

  test('HeartRateMonitor reports null on a drop and recovers after reconnecting', async () => {
    const link = heartRateStrap();
    const monitor = new HeartRateMonitor(link);
    const seen: (number | null)[] = [];
    monitor.onHeartRate((bpm) => seen.push(bpm));
    await monitor.connect();
    link.drop();
    expect(seen).toEqual([null]);
    expect(monitor.connectionState).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(1000);
    expect(monitor.connectionState).toBe('connected');
    link.notify(Uuid.heartRateService, Uuid.heartRateMeasurement, encodeHeartRateMeasurement(120));
    expect(seen).toEqual([null, 120]);
  });

  test('PowerMeter reports power and derives cadence from crank data', async () => {
    const link = new FakeGattLink('Fake pedals');
    link.setValue(Uuid.cyclingPowerService, Uuid.cyclingPowerMeasurement, new Uint8Array(0));
    const meter = new PowerMeter(link);
    const seen: PowerMeterReading[] = [];
    meter.onReading((reading) => seen.push(reading));
    await meter.connect();

    const send = (powerW: number, revolutions: number, eventTime: number) =>
      link.notify(
        Uuid.cyclingPowerService,
        Uuid.cyclingPowerMeasurement,
        encodeCyclingPowerMeasurement({ powerW, crank: { revolutions, eventTime } }),
      );
    send(200, 100, 0);
    send(210, 103, 2048);
    expect(seen[0]).toEqual({ powerW: 200, cadenceRpm: null });
    expect(seen[1]!.powerW).toBe(210);
    expect(seen[1]!.cadenceRpm).toBeCloseTo(90);

    link.drop();
    expect(seen.at(-1)).toEqual({ powerW: 0, cadenceRpm: null });
  });
});
