import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FakeFtmsDevice, type FakeFtmsDeviceOptions } from '../testing/index.ts';
import type { ConnectionState, TrainerMeasurement } from '../trainer.ts';
import { ControlOp, type MachineStatus } from './codec.ts';
import { FtmsTrainer, TrainerCommandError } from './ftms-trainer.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function connected(options: FakeFtmsDeviceOptions = {}) {
  const device = new FakeFtmsDevice(options);
  const trainer = new FtmsTrainer(device);
  await trainer.connect();
  return { device, trainer };
}

const opCodes = (device: FakeFtmsDevice) => device.commands.map((command) => command[0]);

describe('connecting', () => {
  test('reads capabilities, subscribes, takes control and starts a session', async () => {
    const { device, trainer } = await connected({
      powerRange: { minW: 50, maxW: 1500, incrementW: 5 },
    });
    expect(trainer.connectionState).toBe('connected');
    expect(trainer.name).toBe('Fake FTMS trainer');
    expect(trainer.capabilities).toEqual({
      simulation: true,
      erg: true,
      powerRange: { minW: 50, maxW: 1500, incrementW: 5 },
    });
    expect(opCodes(device)).toEqual([ControlOp.requestControl, ControlOp.startOrResume]);
    expect(device.hasControl).toBe(true);
    expect(device.started).toBe(true);
  });

  test('reports the states it passes through', async () => {
    const device = new FakeFtmsDevice();
    const trainer = new FtmsTrainer(device);
    const states: ConnectionState[] = [];
    trainer.onConnectionChange((state) => states.push(state));
    await trainer.connect();
    await trainer.disconnect();
    expect(states).toEqual(['connecting', 'connected', 'disconnected']);
    expect(device.connected).toBe(false);
  });

  test('reflects what the trainer cannot do', async () => {
    const { trainer } = await connected({ simulation: false, erg: false });
    expect(trainer.capabilities).toEqual({ simulation: false, erg: false, powerRange: null });
    await expect(trainer.setGrade(0.05)).rejects.toThrow(/gradient simulation/);
    await expect(trainer.setTargetPower(200)).rejects.toThrow(/ERG/);
  });

  test('works without a power range or a status characteristic', async () => {
    const { trainer } = await connected({ powerRange: null, status: false });
    expect(trainer.capabilities.powerRange).toBeNull();
    await trainer.setTargetPower(5000);
  });

  test('carries on if the session was already started', async () => {
    const device = new FakeFtmsDevice();
    device.forcedResults.set(ControlOp.startOrResume, 'operationFailed');
    const trainer = new FtmsTrainer(device);
    await trainer.connect();
    expect(trainer.connectionState).toBe('connected');
  });

  test('fails cleanly if the trainer refuses control', async () => {
    const device = new FakeFtmsDevice();
    device.forcedResults.set(ControlOp.requestControl, 'operationFailed');
    const trainer = new FtmsTrainer(device);
    await expect(trainer.connect()).rejects.toThrow(TrainerCommandError);
    expect(trainer.connectionState).toBe('disconnected');
    expect(device.connected).toBe(false);
  });

  test('fails cleanly if the device cannot be reached', async () => {
    const device = new FakeFtmsDevice();
    device.failNextConnects = 1;
    const trainer = new FtmsTrainer(device);
    await expect(trainer.connect()).rejects.toThrow(/out of range/);
    expect(trainer.connectionState).toBe('disconnected');
  });
});

describe('measurements', () => {
  test('passes on power and cadence', async () => {
    const { device, trainer } = await connected();
    const seen: TrainerMeasurement[] = [];
    trainer.onMeasurement((m) => seen.push(m));
    device.sendBikeData({ speedKph: 30, cadenceRpm: 90, powerW: 250 });
    expect(seen).toEqual([{ powerW: 250, cadenceRpm: 90, heartRateBpm: null }]);
  });

  test('reads power correctly with either resistance-level size', async () => {
    const { device, trainer } = await connected();
    const seen: number[] = [];
    trainer.onMeasurement((m) => seen.push(m.powerW));
    const data = { speedKph: 25, cadenceRpm: 85, resistanceLevel: 12, powerW: 230 };
    device.sendBikeData(data, { resistanceBytes: 2 });
    device.sendBikeData(data, { resistanceBytes: 1 });
    expect(seen).toEqual([230, 230]);
  });

  test('merges a record split over several packets', async () => {
    const { device, trainer } = await connected();
    const seen: TrainerMeasurement[] = [];
    trainer.onMeasurement((m) => seen.push(m));
    device.sendBikeData({ speedKph: 30, cadenceRpm: 90, powerW: 250 });
    device.sendBikeData({ heartRateBpm: 150 });
    expect(seen.at(-1)).toEqual({ powerW: 250, cadenceRpm: 90, heartRateBpm: 150 });
  });

  test('drops a malformed packet and keeps going', async () => {
    const { device, trainer } = await connected();
    const seen: number[] = [];
    trainer.onMeasurement((m) => seen.push(m.powerW));
    device.notify(0x1826, 0x2ad2, Uint8Array.of(0x44, 0x00, 0x01));
    device.sendBikeData({ speedKph: 30, powerW: 200 });
    expect(seen).toEqual([200]);
  });

  test('exposes raw bike data and stops after unsubscribing', async () => {
    const { device, trainer } = await connected();
    const raw: unknown[] = [];
    const unsubscribe = trainer.onBikeData((data) => raw.push(data));
    device.sendBikeData({ speedKph: 31.5, powerW: 200 });
    unsubscribe();
    device.sendBikeData({ speedKph: 32, powerW: 210 });
    expect(raw).toEqual([{ speedKph: 31.5, powerW: 200 }]);
  });
});

describe('gradient simulation', () => {
  test('sends the grade with the rolling and wind coefficients', async () => {
    const device = new FakeFtmsDevice();
    const trainer = new FtmsTrainer(device, { crr: 0.005, windResistanceKgPerM: 0.3 });
    await trainer.connect();
    await trainer.setGrade(0.065);
    expect(device.simulation!.grade).toBeCloseTo(0.065);
    expect(device.simulation!.crr).toBeCloseTo(0.005);
    expect(device.simulation!.windResistanceKgPerM).toBeCloseTo(0.3);
    expect(device.simulation!.windSpeedMps).toBe(0);
  });

  test('does not resend a grade the trainer already has', async () => {
    const { device, trainer } = await connected();
    await trainer.setGrade(0.05);
    await trainer.setGrade(0.05);
    await trainer.setGrade(0.05001); // below the 0.01 % resolution of the protocol
    expect(device.commandsWithOp(ControlOp.setIndoorBikeSimulation)).toHaveLength(1);
  });

  test('sends only the latest of several quick updates', async () => {
    const { device, trainer } = await connected();
    const all = [0.01, 0.02, 0.03, 0.04, 0.05].map((grade) => trainer.setGrade(grade));
    await Promise.all(all);
    const sent = device.commandsWithOp(ControlOp.setIndoorBikeSimulation);
    expect(sent.length).toBeLessThanOrEqual(2);
    expect(device.simulation!.grade).toBeCloseTo(0.05);
  });

  test('never has two commands in flight', async () => {
    const { device, trainer } = await connected();
    device.silent = true;
    void trainer.setGrade(0.03).catch(() => {});
    void trainer.setGrade(0.04).catch(() => {});
    await vi.advanceTimersByTimeAsync(100);
    expect(device.commandsWithOp(ControlOp.setIndoorBikeSimulation)).toHaveLength(1);
  });
});

describe('ERG mode', () => {
  test('sets a target power and leaves simulation mode', async () => {
    const { device, trainer } = await connected();
    await trainer.setGrade(0.04);
    await trainer.setTargetPower(220);
    expect(device.targetPowerW).toBe(220);
    expect(device.simulation).toBeNull();
  });

  test('keeps the target inside the range the trainer supports', async () => {
    const { device, trainer } = await connected({
      powerRange: { minW: 50, maxW: 800, incrementW: 1 },
    });
    await trainer.setTargetPower(2000);
    expect(device.targetPowerW).toBe(800);
    await trainer.setTargetPower(10);
    expect(device.targetPowerW).toBe(50);
  });

  test('switching back to a grade is sent even if the value was used before', async () => {
    const { device, trainer } = await connected();
    await trainer.setGrade(0.04);
    await trainer.setTargetPower(220);
    await trainer.setGrade(0.04);
    expect(device.simulation!.grade).toBeCloseTo(0.04);
    expect(device.targetPowerW).toBeNull();
  });
});

describe('errors', () => {
  test('a rejected command fails with the trainer’s reason', async () => {
    const { device, trainer } = await connected();
    device.forcedResults.set(ControlOp.setTargetPower, 'invalidParameter');
    const error = await trainer.setTargetPower(200).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TrainerCommandError);
    expect(error).toMatchObject({ opCode: ControlOp.setTargetPower, result: 'invalidParameter' });
  });

  test('a failed command can be retried', async () => {
    const { device, trainer } = await connected();
    device.forcedResults.set(ControlOp.setTargetPower, 'operationFailed');
    await expect(trainer.setTargetPower(200)).rejects.toThrow();
    await trainer.setTargetPower(200);
    expect(device.targetPowerW).toBe(200);
  });

  test('times out if the trainer never answers, then works again', async () => {
    const device = new FakeFtmsDevice();
    const trainer = new FtmsTrainer(device, { commandTimeoutS: 2 });
    await trainer.connect();
    device.silent = true;
    const attempt = trainer.setGrade(0.03).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await attempt).toMatchObject({ result: 'timeout' });

    device.silent = false;
    await trainer.setGrade(0.03);
    expect(device.simulation!.grade).toBeCloseTo(0.03);
  });
});

describe('control permission', () => {
  test('takes control again after the trainer reports it lost', async () => {
    const { device, trainer } = await connected();
    const statuses: MachineStatus[] = [];
    trainer.onStatus((status) => statuses.push(status));
    await trainer.setGrade(0.02);

    device.revokeControl();
    expect(statuses).toEqual([{ kind: 'controlPermissionLost' }]);

    await trainer.setGrade(0.03);
    expect(device.hasControl).toBe(true);
    expect(device.simulation!.grade).toBeCloseTo(0.03);
  });

  test('resends the current mode after losing control, even if unchanged', async () => {
    const { device, trainer } = await connected();
    await trainer.setGrade(0.02);
    device.revokeControl();
    await trainer.setGrade(0.02);
    expect(device.commandsWithOp(ControlOp.setIndoorBikeSimulation)).toHaveLength(2);
  });

  test('recovers if control was lost without a status notification', async () => {
    const { device, trainer } = await connected({ status: false });
    device.hasControl = false;
    await trainer.setTargetPower(210);
    expect(device.targetPowerW).toBe(210);
    expect(device.commandsWithOp(ControlOp.requestControl)).toHaveLength(2);
  });
});

describe('reconnection', () => {
  test('reconnects after a drop and restores the mode', async () => {
    const { device, trainer } = await connected();
    const states: ConnectionState[] = [];
    trainer.onConnectionChange((state) => states.push(state));
    await trainer.setGrade(0.06);

    device.drop();
    expect(trainer.connectionState).toBe('reconnecting');
    device.simulation = null;

    await vi.advanceTimersByTimeAsync(1000);
    expect(states).toEqual(['reconnecting', 'connected']);
    expect(device.hasControl).toBe(true);
    expect(device.simulation!.grade).toBeCloseTo(0.06);
  });

  test('reports zero power when the connection drops', async () => {
    const { device, trainer } = await connected();
    const seen: TrainerMeasurement[] = [];
    device.sendBikeData({ speedKph: 30, cadenceRpm: 90, powerW: 250 });
    trainer.onMeasurement((m) => seen.push(m));
    device.drop();
    expect(seen).toEqual([{ powerW: 0, cadenceRpm: null, heartRateBpm: null }]);
  });

  test('remembers a mode set while reconnecting and applies it afterwards', async () => {
    const { device, trainer } = await connected();
    device.drop();
    await trainer.setTargetPower(240);
    expect(device.targetPowerW).toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    expect(device.targetPowerW).toBe(240);
  });

  test('keeps trying with growing delays', async () => {
    const { device, trainer } = await connected();
    device.failNextConnects = 3;
    device.drop();
    const before = device.connectCount;

    await vi.advanceTimersByTimeAsync(1000); // 1st attempt fails
    await vi.advanceTimersByTimeAsync(2000); // 2nd fails
    await vi.advanceTimersByTimeAsync(4000); // 3rd fails
    expect(device.connectCount - before).toBe(3);
    expect(trainer.connectionState).toBe('reconnecting');

    await vi.advanceTimersByTimeAsync(8000); // 4th succeeds
    expect(trainer.connectionState).toBe('connected');
  });

  test('gives up after the configured number of attempts', async () => {
    const device = new FakeFtmsDevice();
    const trainer = new FtmsTrainer(device, { maxReconnectAttempts: 2, reconnectDelaysS: [1] });
    await trainer.connect();
    device.failNextConnects = 99;
    device.drop();
    await vi.advanceTimersByTimeAsync(2000);
    expect(trainer.connectionState).toBe('disconnected');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(device.connectCount).toBe(3);
  });

  test('a command in flight fails when the connection drops', async () => {
    const { device, trainer } = await connected();
    device.silent = true;
    const attempt = trainer.setGrade(0.03).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    device.drop();
    expect(await attempt).toMatchObject({ result: 'disconnected' });
  });

  test('disconnecting on purpose stops reconnection', async () => {
    const { device, trainer } = await connected();
    device.failNextConnects = 99;
    device.drop();
    await trainer.disconnect();
    const attempts = device.connectCount;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(device.connectCount).toBe(attempts);
    expect(trainer.connectionState).toBe('disconnected');
  });

  test('can connect again after a deliberate disconnect', async () => {
    const { device, trainer } = await connected();
    await trainer.disconnect();
    await trainer.connect();
    expect(trainer.connectionState).toBe('connected');
    await trainer.setGrade(0.01);
    expect(device.simulation!.grade).toBeCloseTo(0.01);
  });
});
