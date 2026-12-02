import { TrainerGradeController, type TrainerGradeOptions } from './trainer-grade.ts';

/** What to send to the trainer: a road gradient (simulation mode) or a target power (ERG). */
export type TrainerCommand = { kind: 'grade'; grade: number } | { kind: 'power'; watts: number };

export interface TrainerControlOptions {
  grade?: TrainerGradeOptions;
  /** ERG limits the trainer reported. Targets are clamped and rounded to them. */
  minPowerW?: number;
  maxPowerW?: number;
  powerIncrementW?: number;
  /** Smallest ERG change worth sending, in watts. Default 1. */
  powerThresholdW?: number;
  /**
   * A change of at least this many watts is sent at once, even within `minIntervalS` of the
   * last command. This is the start of a new interval. Default 10.
   */
  powerStepW?: number;
  /** Shortest time between two ERG updates during a ramp, in seconds. Default 1. */
  minIntervalS?: number;
}

/**
 * Decides which command to send to the trainer on each engine tick.
 *
 * With a target power the trainer runs in ERG mode. Without one it follows the road through a
 * `TrainerGradeController`. A switch between the two modes is sent at once.
 *
 * There is no ramp between ERG targets: trainers already ease into a new target themselves,
 * and an extra ramp in the app would only shorten short intervals.
 */
export class TrainerControl {
  readonly #grade: TrainerGradeController;
  readonly #minPowerW: number;
  readonly #maxPowerW: number;
  readonly #incrementW: number;
  readonly #thresholdW: number;
  readonly #stepW: number;
  readonly #minIntervalS: number;

  #mode: 'grade' | 'power' | null = null;
  #sentW: number | null = null;
  #sentAtS = Number.NEGATIVE_INFINITY;

  constructor(options: TrainerControlOptions = {}) {
    this.#grade = new TrainerGradeController(options.grade);
    this.#minPowerW = options.minPowerW ?? 0;
    this.#maxPowerW = options.maxPowerW ?? Number.POSITIVE_INFINITY;
    this.#incrementW =
      options.powerIncrementW && options.powerIncrementW > 0 ? options.powerIncrementW : 1;
    this.#thresholdW = options.powerThresholdW ?? 1;
    this.#stepW = options.powerStepW ?? 10;
    this.#minIntervalS = options.minIntervalS ?? 1;
  }

  /** The gradient the rider feels for a road gradient, after difficulty and limits. */
  feltGrade(roadGrade: number): number {
    return this.#grade.feltGrade(roadGrade);
  }

  /** The ERG target that would be sent for a wanted power, after the trainer's limits. */
  ergTarget(watts: number): number {
    const clamped = Math.max(this.#minPowerW, Math.min(this.#maxPowerW, watts));
    return Math.round(clamped / this.#incrementW) * this.#incrementW;
  }

  /**
   * Call on every engine tick. `targetW` is the power to hold, or null to follow the road.
   * Returns the command to send now, or null.
   */
  update(input: {
    targetW: number | null;
    roadGrade: number;
    timeS: number;
  }): TrainerCommand | null {
    const { targetW, roadGrade, timeS } = input;

    if (targetW === null) {
      if (this.#mode !== 'grade') {
        this.#mode = 'grade';
        this.#sentW = null;
        this.#grade.reset();
      }
      const grade = this.#grade.update(roadGrade, timeS);
      return grade === null ? null : { kind: 'grade', grade };
    }

    const watts = this.ergTarget(targetW);
    if (this.#mode === 'power' && this.#sentW !== null) {
      const change = Math.abs(watts - this.#sentW);
      if (change < this.#thresholdW) return null;
      if (change < this.#stepW && timeS - this.#sentAtS < this.#minIntervalS) return null;
    }
    this.#mode = 'power';
    this.#sentW = watts;
    this.#sentAtS = timeS;
    return { kind: 'power', watts };
  }

  /** Forget what was sent, so the next update is sent regardless. Use after a reconnection. */
  reset(): void {
    this.#mode = null;
    this.#sentW = null;
    this.#sentAtS = Number.NEGATIVE_INFINITY;
    this.#grade.reset();
  }
}
