import { describe, expect, test } from 'vitest';
import { TrainerControl } from './trainer-control.ts';

describe('ERG', () => {
  test('sends the first target at once', () => {
    const control = new TrainerControl();
    expect(control.update({ targetW: 200, roadGrade: 0.05, timeS: 0 })).toEqual({
      kind: 'power',
      watts: 200,
    });
  });

  test('ignores changes under the threshold', () => {
    const control = new TrainerControl();
    control.update({ targetW: 200, roadGrade: 0, timeS: 0 });
    expect(control.update({ targetW: 200.4, roadGrade: 0, timeS: 5 })).toBeNull();
  });

  test('limits small ramp changes to one a second', () => {
    const control = new TrainerControl();
    control.update({ targetW: 200, roadGrade: 0, timeS: 0 });
    expect(control.update({ targetW: 203, roadGrade: 0, timeS: 0.5 })).toBeNull();
    expect(control.update({ targetW: 203, roadGrade: 0, timeS: 1 })).toEqual({
      kind: 'power',
      watts: 203,
    });
  });

  test('sends a new interval at once', () => {
    const control = new TrainerControl();
    control.update({ targetW: 200, roadGrade: 0, timeS: 0 });
    expect(control.update({ targetW: 300, roadGrade: 0, timeS: 0.1 })).toEqual({
      kind: 'power',
      watts: 300,
    });
  });

  test('clamps and rounds to the trainer limits', () => {
    const control = new TrainerControl({ minPowerW: 25, maxPowerW: 1500, powerIncrementW: 5 });
    expect(control.ergTarget(12)).toBe(25);
    expect(control.ergTarget(2000)).toBe(1500);
    expect(control.ergTarget(203)).toBe(205);
  });
});

describe('switching modes', () => {
  test('a free part switches to the road gradient at once', () => {
    const control = new TrainerControl({ grade: { difficulty: 0.5 } });
    control.update({ targetW: 200, roadGrade: 0.04, timeS: 0 });
    expect(control.update({ targetW: null, roadGrade: 0.04, timeS: 0.1 })).toEqual({
      kind: 'grade',
      grade: 0.02,
    });
  });

  test('switching back to ERG is sent at once, even with the same target', () => {
    const control = new TrainerControl();
    control.update({ targetW: 200, roadGrade: 0, timeS: 0 });
    control.update({ targetW: null, roadGrade: 0, timeS: 0.1 });
    expect(control.update({ targetW: 200, roadGrade: 0, timeS: 0.2 })).toEqual({
      kind: 'power',
      watts: 200,
    });
  });

  test('reset sends the current state again', () => {
    const control = new TrainerControl();
    control.update({ targetW: 200, roadGrade: 0, timeS: 0 });
    control.reset();
    expect(control.update({ targetW: 200, roadGrade: 0, timeS: 0.1 })).toEqual({
      kind: 'power',
      watts: 200,
    });
  });

  test('without a target, behaves like the grade controller', () => {
    const control = new TrainerControl({ grade: { difficulty: 1, maxGrade: 0.1 } });
    expect(control.update({ targetW: null, roadGrade: 0.2, timeS: 0 })).toEqual({
      kind: 'grade',
      grade: 0.1,
    });
    expect(control.update({ targetW: null, roadGrade: 0.2, timeS: 2 })).toBeNull();
  });
});
