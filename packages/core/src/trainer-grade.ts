/**
 * Decides what gradient to send to the trainer and when.
 *
 * The engine always uses the real gradient for speed. What the rider feels can be scaled down
 * ("trainer difficulty", as in other apps): at 50 % a 10 % climb feels like 5 %. The result is
 * capped to what is comfortable and what trainers handle, and only sent when it has changed
 * noticeably, at most about once a second, because a trainer handles one command at a time.
 */

export interface TrainerGradeOptions {
  /** Share of the real gradient the rider feels, 0 to 1. Default 0.5. */
  difficulty?: number;
  /** Steepest climb sent to the trainer, as a fraction. Default 0.15. */
  maxGrade?: number;
  /** Steepest descent sent to the trainer, as a negative fraction. Default -0.1. */
  minGrade?: number;
  /** Smallest change worth sending, as a fraction. Default 0.001 (0.1 %). */
  threshold?: number;
  /** Shortest time between two updates, in seconds. Default 1. */
  minIntervalS?: number;
  /**
   * Largest change in one update, as a fraction, so a sudden change of road is eased in over a
   * few updates. Default 0.02 (2 %).
   */
  maxStep?: number;
}

export class TrainerGradeController {
  readonly difficulty: number;
  readonly maxGrade: number;
  readonly minGrade: number;
  readonly #threshold: number;
  readonly #minIntervalS: number;
  readonly #maxStep: number;

  #sent: number | null = null;
  #sentAtS = Number.NEGATIVE_INFINITY;

  constructor(options: TrainerGradeOptions = {}) {
    this.difficulty = options.difficulty ?? 0.5;
    this.maxGrade = options.maxGrade ?? 0.15;
    this.minGrade = options.minGrade ?? -0.1;
    this.#threshold = options.threshold ?? 0.001;
    this.#minIntervalS = options.minIntervalS ?? 1;
    this.#maxStep = options.maxStep ?? 0.02;
    if (!(this.difficulty >= 0 && this.difficulty <= 1)) {
      throw new RangeError('difficulty must be between 0 and 1');
    }
    if (!(this.minGrade <= 0 && this.maxGrade >= 0)) {
      throw new RangeError('minGrade must be zero or less and maxGrade zero or more');
    }
  }

  /** The gradient the rider should feel for a given road gradient. */
  feltGrade(roadGrade: number): number {
    const scaled = roadGrade * this.difficulty;
    return Math.max(this.minGrade, Math.min(this.maxGrade, scaled));
  }

  /**
   * Call on every engine tick with the road gradient and the ride time. Returns the gradient to
   * send now, or null if nothing needs sending.
   */
  update(roadGrade: number, timeS: number): number | null {
    const felt = this.feltGrade(roadGrade);
    if (this.#sent !== null && Math.abs(felt - this.#sent) < this.#threshold) return null;
    if (timeS - this.#sentAtS < this.#minIntervalS) return null;
    const last = this.#sent ?? felt;
    this.#sent = Math.max(last - this.#maxStep, Math.min(last + this.#maxStep, felt));
    this.#sentAtS = timeS;
    return this.#sent;
  }

  /** Forget what was sent, so the next update is sent regardless. Use after a reconnection. */
  reset(): void {
    this.#sent = null;
    this.#sentAtS = Number.NEGATIVE_INFINITY;
  }
}
