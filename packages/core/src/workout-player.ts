import {
  segmentTarget,
  toWatts,
  type Workout,
  type WorkoutSegment,
  workoutSegments,
} from './workout.ts';

/** Default time a cue stays on screen. */
export const DEFAULT_CUE_S = 10;

export interface WorkoutPlayerOptions {
  /** The rider's FTP in watts, for workouts given as a fraction of FTP. */
  ftpW: number;
  /** Multiplier on every target, 1 = as written. Default 1. */
  bias?: number;
}

export interface WorkoutPlayerState {
  /** `complete` once the last segment has ended. */
  status: 'active' | 'complete';
  /** Seconds into the workout. */
  elapsedS: number;
  /** Planned length, including any extensions and minus skipped time. */
  totalS: number;
  /** The current segment, or null once complete or for an empty workout. */
  segment: WorkoutSegment | null;
  segmentElapsedS: number;
  segmentRemainingS: number;
  /** Target to hold now in watts, after bias. Null on free steps and once complete. */
  targetW: number | null;
  /** The segment after this one, if any. */
  next: WorkoutSegment | null;
  /** Target at the start of the next segment, in watts after bias. */
  nextTargetW: number | null;
  cadenceRpm: number | null;
  /** Cue text to show now, if any. */
  cue: string | null;
  bias: number;
}

interface TimedCue {
  stepIndex: number;
  offsetS: number;
  text: string;
  durationS: number;
}

const MIN_BIAS = 0.5;
const MAX_BIAS = 1.5;

/**
 * Plays a workout against a clock the caller advances, like the engine's ride. The caller passes
 * riding time only, so a paused ride pauses the workout.
 *
 * The rider can skip the rest of the current segment, extend it, and scale every target with a
 * bias. Skips and extensions change the segment's length, so later segments and their cues move
 * with them.
 */
export class WorkoutPlayer {
  readonly workout: Workout;
  readonly ftpW: number;

  readonly #segments: WorkoutSegment[];
  /** Current length of each segment, after skips and extensions. */
  readonly #durations: number[];
  readonly #cues: TimedCue[];
  #bias: number;
  #elapsedS = 0;
  #index = 0;
  /** Elapsed time at which the current segment started. */
  #segmentStartS = 0;

  constructor(workout: Workout, options: WorkoutPlayerOptions) {
    if (!(options.ftpW > 0)) throw new RangeError('ftpW must be positive');
    this.workout = workout;
    this.ftpW = options.ftpW;
    this.#bias = clampBias(options.bias ?? 1);
    this.#segments = workoutSegments(workout);
    this.#durations = this.#segments.map((s) => s.durationS);
    this.#cues = workout.steps.flatMap((step, stepIndex) =>
      (step.cues ?? []).map((cue) => ({
        stepIndex,
        offsetS: cue.offsetS,
        text: cue.text,
        durationS: cue.durationS ?? DEFAULT_CUE_S,
      })),
    );
  }

  get segments(): readonly WorkoutSegment[] {
    return this.#segments;
  }

  /** Segments with their current start times and lengths, after skips and extensions. */
  get timeline(): WorkoutSegment[] {
    let startS = 0;
    return this.#segments.map((segment, i) => {
      const durationS = this.#durations[i]!;
      const adjusted = { ...segment, startS, durationS };
      startS += durationS;
      return adjusted;
    });
  }

  get bias(): number {
    return this.#bias;
  }

  /** Move workout time forward. */
  advance(seconds: number): void {
    if (!(seconds > 0)) return;
    this.#elapsedS += seconds;
    while (
      this.#index < this.#segments.length &&
      this.#elapsedS >= this.#segmentStartS + this.#durations[this.#index]!
    ) {
      this.#segmentStartS += this.#durations[this.#index]!;
      this.#index++;
    }
  }

  /** End the current segment now and move to the next. */
  skip(): void {
    if (this.#index >= this.#segments.length) return;
    this.#durations[this.#index] = this.#elapsedS - this.#segmentStartS;
    this.#segmentStartS = this.#elapsedS;
    this.#index++;
  }

  /** Make the current segment longer. */
  extend(seconds: number): void {
    if (this.#index >= this.#segments.length || !(seconds > 0)) return;
    this.#durations[this.#index]! += seconds;
  }

  /** Set the multiplier on all targets, limited to 50 to 150 %. */
  setBias(bias: number): void {
    this.#bias = clampBias(bias);
  }

  get state(): WorkoutPlayerState {
    const totalS = this.#durations.reduce((a, b) => a + b, 0);
    const segment = this.#segments[this.#index] ?? null;
    const next = this.#segments[this.#index + 1] ?? null;
    const base = {
      elapsedS: this.#elapsedS,
      totalS,
      next,
      bias: this.#bias,
      cue: this.#activeCue(),
    };
    if (!segment) {
      return {
        ...base,
        status: 'complete',
        segment: null,
        segmentElapsedS: 0,
        segmentRemainingS: 0,
        targetW: null,
        nextTargetW: null,
        cadenceRpm: null,
      };
    }
    const segmentElapsedS = this.#elapsedS - this.#segmentStartS;
    const duration = this.#durations[this.#index]!;
    // An extended ramp holds its end target for the extra time.
    const offset = Math.min(segmentElapsedS, segment.durationS);
    return {
      ...base,
      status: 'active',
      segment,
      segmentElapsedS,
      segmentRemainingS: Math.max(0, duration - segmentElapsedS),
      targetW: this.#watts(segmentTarget(segment, offset)),
      nextTargetW: next ? this.#watts(segmentTarget(next, 0)) : null,
      cadenceRpm: segment.cadenceRpm,
    };
  }

  #watts(target: number | null): number | null {
    if (target === null) return null;
    return Math.round(toWatts(target, this.workout.powerUnit, this.ftpW) * this.#bias);
  }

  /** Start time of each step, after skips and extensions of earlier segments. */
  #stepStarts(): Map<number, number> {
    const starts = new Map<number, number>();
    let start = 0;
    for (let i = 0; i < this.#segments.length; i++) {
      const { stepIndex } = this.#segments[i]!;
      if (!starts.has(stepIndex)) starts.set(stepIndex, start);
      start += this.#durations[i]!;
    }
    return starts;
  }

  #activeCue(): string | null {
    if (this.#cues.length === 0) return null;
    const starts = this.#stepStarts();
    let active: string | null = null;
    let latest = -Infinity;
    for (const cue of this.#cues) {
      const start = starts.get(cue.stepIndex);
      if (start === undefined) continue;
      const at = start + cue.offsetS;
      if (this.#elapsedS >= at && this.#elapsedS < at + cue.durationS && at > latest) {
        active = cue.text;
        latest = at;
      }
    }
    return active;
  }
}

function clampBias(bias: number): number {
  if (!Number.isFinite(bias)) return 1;
  return Math.max(MIN_BIAS, Math.min(MAX_BIAS, bias));
}
