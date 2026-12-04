import { describe, expect, test } from 'vitest';
import { TrainerGradeController } from './trainer-grade.ts';

describe('feltGrade', () => {
  test('scales by difficulty', () => {
    const controller = new TrainerGradeController({ difficulty: 0.5 });
    expect(controller.feltGrade(0.1)).toBeCloseTo(0.05);
    expect(controller.feltGrade(-0.04)).toBeCloseTo(-0.02);
    expect(new TrainerGradeController({ difficulty: 1 }).feltGrade(0.08)).toBeCloseTo(0.08);
    expect(new TrainerGradeController({ difficulty: 0 }).feltGrade(0.12)).toBe(0);
  });

  test('caps climbs and descents', () => {
    const controller = new TrainerGradeController({
      difficulty: 1,
      maxGrade: 0.15,
      minGrade: -0.1,
    });
    expect(controller.feltGrade(0.22)).toBe(0.15);
    expect(controller.feltGrade(-0.18)).toBe(-0.1);
  });

  test('rejects invalid options', () => {
    expect(() => new TrainerGradeController({ difficulty: 1.5 })).toThrow(RangeError);
    expect(() => new TrainerGradeController({ difficulty: Number.NaN })).toThrow(RangeError);
    expect(() => new TrainerGradeController({ maxGrade: -0.1 })).toThrow(RangeError);
  });
});

describe('update', () => {
  test('sends the first value immediately', () => {
    expect(new TrainerGradeController({ difficulty: 1 }).update(0.03, 0)).toBeCloseTo(0.03);
  });

  test('does not resend an unchanged or barely changed grade', () => {
    const controller = new TrainerGradeController({ difficulty: 1 });
    controller.update(0.05, 0);
    expect(controller.update(0.05, 5)).toBeNull();
    expect(controller.update(0.0505, 6)).toBeNull();
    expect(controller.update(0.052, 7)).toBeCloseTo(0.052);
  });

  test('waits at least the minimum interval between updates', () => {
    const controller = new TrainerGradeController({ difficulty: 1, minIntervalS: 1 });
    controller.update(0.01, 10);
    expect(controller.update(0.02, 10.5)).toBeNull();
    expect(controller.update(0.025, 11)).toBeCloseTo(0.025);
  });

  test('eases into a sudden change, up or down', () => {
    const controller = new TrainerGradeController({ difficulty: 1 });
    controller.update(0, 0);
    expect([1, 2, 3, 4].map((t) => controller.update(0.05, t))).toEqual([
      expect.closeTo(0.02),
      expect.closeTo(0.04),
      expect.closeTo(0.05),
      null,
    ]);
    expect(controller.update(0, 5)).toBeCloseTo(0.03);
  });

  test('a capped grade is not resent while the road stays steeper than the cap', () => {
    const controller = new TrainerGradeController({ difficulty: 1, maxGrade: 0.1 });
    expect(controller.update(0.12, 0)).toBe(0.1);
    expect(controller.update(0.14, 2)).toBeNull();
  });

  test('reset makes the next update go out', () => {
    const controller = new TrainerGradeController({ difficulty: 1 });
    controller.update(0.05, 0);
    controller.reset();
    expect(controller.update(0.05, 0.1)).toBeCloseTo(0.05);
  });

  test('over a varying climb, sends at most once a second', () => {
    const controller = new TrainerGradeController({ difficulty: 1 });
    const sentAt: number[] = [];
    for (let tick = 0; tick < 600; tick++) {
      const timeS = tick / 10;
      if (controller.update(0.06 + 0.03 * Math.sin(timeS), timeS) !== null) sentAt.push(timeS);
    }
    for (let i = 1; i < sentAt.length; i++) {
      expect(sentAt[i]! - sentAt[i - 1]!).toBeGreaterThanOrEqual(1 - 1e-9);
    }
    expect(sentAt.length).toBeGreaterThan(30);
  });
});
