import { describe, expect, test } from 'vitest';
import {
  gradientRider,
  scriptedRider,
  SimulatedTrainer,
  steadyRider,
  type TrainerMeasurement,
} from './index.ts';

const DT = 0.1;

function run(trainer: SimulatedTrainer, seconds: number): TrainerMeasurement {
  let last = trainer.step(DT);
  for (let i = 1; i < seconds / DT; i++) last = trainer.step(DT);
  return last;
}

describe('rider models', () => {
  test('steadyRider holds its power', () => {
    expect(steadyRider(200)({ timeS: 0, grade: 0 })).toEqual({ powerW: 200, cadenceRpm: 90 });
    expect(steadyRider(200, 80)({ timeS: 999, grade: 0.1 }).cadenceRpm).toBe(80);
  });

  test('scriptedRider follows its segments and then stops', () => {
    const rider = scriptedRider([
      { durationS: 60, powerW: 100 },
      { durationS: 30, powerW: 250, cadenceRpm: 100 },
      { durationS: 10, powerW: 0 },
    ]);
    const at = (timeS: number) => rider({ timeS, grade: 0 });
    expect(at(0)).toEqual({ powerW: 100, cadenceRpm: 90 });
    expect(at(59.9).powerW).toBe(100);
    expect(at(60)).toEqual({ powerW: 250, cadenceRpm: 100 });
    expect(at(95)).toEqual({ powerW: 0, cadenceRpm: 0 });
    expect(at(1000)).toEqual({ powerW: 0, cadenceRpm: 0 });
  });

  test('scriptedRider rejects bad segments', () => {
    expect(() => scriptedRider([{ durationS: 0, powerW: 100 }])).toThrow(RangeError);
    expect(() => scriptedRider([{ durationS: 10, powerW: -5 }])).toThrow(RangeError);
  });

  test('gradientRider pushes harder uphill, eases downhill and respects its limits', () => {
    const rider = gradientRider({ flatPowerW: 200, wattsPerGradePercent: 15, maxPowerW: 300 });
    const at = (grade: number) => rider({ timeS: 0, grade });
    expect(at(0).powerW).toBe(200);
    expect(at(0.04).powerW).toBeCloseTo(260);
    expect(at(0.2).powerW).toBe(300);
    expect(at(-0.04).powerW).toBeCloseTo(140);
    expect(at(-0.2)).toEqual({ powerW: 0, cadenceRpm: 0 });
    expect(at(0.08).cadenceRpm).toBeLessThan(at(0).cadenceRpm);
  });
});

describe('SimulatedTrainer', () => {
  test('emits a measurement to every listener on each step', () => {
    const trainer = new SimulatedTrainer({ rider: steadyRider(200), heartRateBpm: 140 });
    const seen: TrainerMeasurement[] = [];
    const unsubscribe = trainer.onMeasurement((m) => seen.push(m));
    const returned = trainer.step(DT);
    expect(seen).toEqual([returned]);
    expect(returned.heartRateBpm).toBe(140);
    unsubscribe();
    trainer.step(DT);
    expect(seen).toHaveLength(1);
  });

  test('power follows the rider with a lag and settles', () => {
    const trainer = new SimulatedTrainer({ rider: steadyRider(200), responseTimeS: 1 });
    const first = trainer.step(DT).powerW;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(50);
    expect(run(trainer, 10).powerW).toBeCloseTo(200, 1);
  });

  test('a response time of zero is instant', () => {
    const trainer = new SimulatedTrainer({ rider: steadyRider(200), responseTimeS: 0 });
    expect(trainer.step(DT).powerW).toBe(200);
  });

  test('reads exactly zero once the rider has stopped', () => {
    const trainer = new SimulatedTrainer({
      rider: scriptedRider([{ durationS: 5, powerW: 200 }]),
    });
    run(trainer, 5);
    expect(run(trainer, 10)).toMatchObject({ powerW: 0, cadenceRpm: 0 });
  });

  test('simulation mode passes the grade to the rider', async () => {
    const trainer = new SimulatedTrainer({ rider: gradientRider({ flatPowerW: 200 }) });
    await trainer.setGrade(0.04);
    expect(trainer.grade).toBe(0.04);
    expect(run(trainer, 10).powerW).toBeCloseTo(260, 1);
  });

  test('ERG mode holds the target power whatever the rider intends', async () => {
    const trainer = new SimulatedTrainer({ rider: steadyRider(120) });
    await trainer.setTargetPower(250);
    expect(trainer.targetPowerW).toBe(250);
    expect(run(trainer, 10).powerW).toBeCloseTo(250, 1);
  });

  test('ERG mode gives no power when the rider is not pedalling', async () => {
    const trainer = new SimulatedTrainer({ rider: steadyRider(0, 0) });
    await trainer.setTargetPower(250);
    expect(run(trainer, 5).powerW).toBe(0);
  });

  test('setting a grade leaves ERG mode and the reverse', async () => {
    const trainer = new SimulatedTrainer({ rider: steadyRider(150) });
    await trainer.setTargetPower(250);
    await trainer.setGrade(0.03);
    expect(trainer.targetPowerW).toBeNull();
    await trainer.setTargetPower(200);
    expect(trainer.grade).toBe(0);
  });

  test('rejects a non-positive step', () => {
    const trainer = new SimulatedTrainer({ rider: steadyRider(150) });
    expect(() => trainer.step(0)).toThrow(RangeError);
  });

  test('is deterministic', () => {
    const play = () => {
      const trainer = new SimulatedTrainer({ rider: gradientRider({ flatPowerW: 180 }) });
      const out: number[] = [];
      for (let i = 0; i < 500; i++) {
        void trainer.setGrade(Math.sin(i / 40) * 0.08);
        out.push(trainer.step(DT).powerW);
      }
      return out;
    };
    expect(play()).toEqual(play());
  });
});
