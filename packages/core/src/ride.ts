import { ascentBetween, type Course, elevationAt, gradeAt } from './course.ts';
import {
  createPhysicsParams,
  type Environment,
  type PhysicsParams,
  type RiderProfile,
  stepSpeed,
} from './physics.ts';

export type RideStatus = 'ready' | 'riding' | 'paused' | 'finished';

/** Latest values from the trainer and sensors. */
export interface RideInput {
  powerW: number;
  cadenceRpm?: number | null;
  heartRateBpm?: number | null;
}

export interface RideState {
  status: RideStatus;
  /** Why the ride is paused: by the rider, or automatically because they stopped. */
  pauseReason: 'user' | 'auto' | null;
  /** Seconds since the ride started, including pauses. */
  elapsedS: number;
  /** Seconds spent riding, excluding pauses. */
  movingS: number;
  distanceM: number;
  speedMps: number;
  /**
   * Position along the course. Equal to `distanceM` unless the ride loops, in which case it
   * starts again from zero at the end of each lap.
   */
  positionM: number;
  /** Completed laps of the course. Always 0 unless the ride loops. */
  courseLaps: number;
  elevationM: number;
  /** Current grade as a fraction. This is the value to send to the trainer. */
  grade: number;
  /** Total metres climbed. */
  ascentM: number;
  /** Mechanical work done at the pedals, in joules. */
  workJ: number;
  powerW: number;
  cadenceRpm: number | null;
  heartRateBpm: number | null;
}

/** One record per second of riding. */
export interface RideSample {
  elapsedS: number;
  distanceM: number;
  /** Position along the course; see `RideState.positionM`. */
  positionM: number;
  speedMps: number;
  elevationM: number;
  grade: number;
  /** Mean power over the second. */
  powerW: number;
  cadenceRpm: number | null;
  heartRateBpm: number | null;
}

export interface RideEvent {
  type: 'start' | 'pause' | 'resume' | 'lap' | 'finish';
  elapsedS: number;
  reason?: 'user' | 'auto';
}

export interface RideRecording {
  samples: readonly RideSample[];
  events: readonly RideEvent[];
}

export interface RideOptions {
  course: Course;
  rider: RiderProfile;
  environment?: Partial<Environment>;
  /** Simulation steps per second. Must be a positive integer. Default 10. */
  tickHz?: number;
  /** Pause automatically when the rider stops pedalling and the bike has stopped. Default true. */
  autoPause?: boolean;
  /**
   * Longest gap `advance` will catch up on, in seconds. Anything beyond it is dropped, so a
   * suspended browser tab does not replay minutes of riding with stale input. Default 5.
   */
  maxCatchUpS?: number;
  /**
   * At the end of the course, start again from the beginning instead of finishing. Used for
   * workouts, which run on time rather than distance. Default false.
   */
  loop?: boolean;
  /**
   * The course is extended while riding (free riding), so reaching its end means the road
   * ahead is not known yet: wait there instead of finishing. Cannot be combined with `loop`.
   * Default false.
   */
  openEnded?: boolean;
}

/**
 * A single ride on a course.
 *
 * The ride has no clock. The caller tells it how much time has passed with `advance`, or steps
 * it one fixed tick at a time with `tick`. Given the same sequence of calls it always produces
 * the same result.
 */
export class Ride {
  readonly tickHz: number;

  #course: Course;
  readonly #params: PhysicsParams;
  readonly #autoPause: boolean;
  readonly #maxCatchUpS: number;
  readonly #loop: boolean;
  readonly #openEnded: boolean;
  readonly #dt: number;

  #status: RideStatus = 'ready';
  #pauseReason: 'user' | 'auto' | null = null;
  #ticks = 0;
  #movingTicks = 0;
  #distanceM = 0;
  #speedMps = 0;
  #ascentM = 0;
  #workJ = 0;
  #input: Required<RideInput> = { powerW: 0, cadenceRpm: null, heartRateBpm: null };
  #pendingS = 0;

  #samples: RideSample[] = [];
  #events: RideEvent[] = [];
  #sampleTicks = 0;
  #samplePowerSum = 0;

  constructor(options: RideOptions) {
    const tickHz = options.tickHz ?? 10;
    if (!Number.isInteger(tickHz) || tickHz <= 0) {
      throw new RangeError('tickHz must be a positive integer');
    }
    this.#course = options.course;
    this.tickHz = tickHz;
    this.#dt = 1 / tickHz;
    this.#params = createPhysicsParams(options.rider, options.environment);
    this.#autoPause = options.autoPause ?? true;
    this.#maxCatchUpS = options.maxCatchUpS ?? 5;
    this.#loop = options.loop ?? false;
    this.#openEnded = options.openEnded ?? false;
    if (this.#loop && this.#openEnded) {
      throw new RangeError('A ride cannot both loop and be open-ended');
    }
  }

  get course(): Course {
    return this.#course;
  }

  /**
   * Replace the course of an open-ended ride: the road behind the rider must be the same, the
   * road ahead may be longer or different. The course may not end before the rider's position.
   */
  setCourse(course: Course): void {
    if (!this.#openEnded) throw new Error('Only an open-ended ride can change its course');
    if (course.lengthM < this.#distanceM) {
      throw new RangeError('The new course ends before the rider’s position');
    }
    this.#course = course;
  }

  /** Position along the course for a distance ridden. */
  #positionAt(distanceM: number): number {
    if (!this.#loop) return distanceM;
    return distanceM % this.course.lengthM;
  }

  get state(): RideState {
    return {
      status: this.#status,
      pauseReason: this.#pauseReason,
      elapsedS: this.#ticks / this.tickHz,
      movingS: this.#movingTicks / this.tickHz,
      distanceM: this.#distanceM,
      speedMps: this.#speedMps,
      positionM: this.#positionAt(this.#distanceM),
      courseLaps: this.#loop ? Math.floor(this.#distanceM / this.course.lengthM) : 0,
      elevationM: elevationAt(this.course, this.#positionAt(this.#distanceM)),
      grade: gradeAt(this.course, this.#positionAt(this.#distanceM)),
      ascentM: this.#ascentM,
      workJ: this.#workJ,
      powerW: this.#input.powerW,
      cadenceRpm: this.#input.cadenceRpm,
      heartRateBpm: this.#input.heartRateBpm,
    };
  }

  get recording(): RideRecording {
    return { samples: this.#samples, events: this.#events };
  }

  /** Begin the ride. Does nothing unless the ride is ready. */
  start(): void {
    if (this.#status !== 'ready') return;
    this.#status = 'riding';
    this.#addEvent('start');
  }

  /** Pause until `resume` is called. Does nothing unless riding or auto-paused. */
  pause(): void {
    if (this.#status === 'riding') {
      this.#enterPause('user');
    } else if (this.#status === 'paused' && this.#pauseReason === 'auto') {
      // The rider confirms the pause, so pedalling alone no longer resumes it.
      this.#pauseReason = 'user';
    }
  }

  /** Resume a paused ride. */
  resume(): void {
    if (this.#status !== 'paused') return;
    this.#leavePause();
  }

  /** Mark a lap at the current moment. */
  lap(): void {
    if (this.#status === 'riding') this.#addEvent('lap');
  }

  /** End the ride now. Does nothing if it has not started or has already finished. */
  finish(): void {
    if (this.#status === 'ready' || this.#status === 'finished') return;
    this.#flushSample();
    this.#status = 'finished';
    this.#pauseReason = null;
    this.#speedMps = 0;
    this.#addEvent('finish');
  }

  /** Provide the latest sensor values. Missing or invalid power counts as zero. */
  setInput(input: RideInput): void {
    this.#input = {
      powerW: Number.isFinite(input.powerW) && input.powerW > 0 ? input.powerW : 0,
      cadenceRpm: input.cadenceRpm ?? null,
      heartRateBpm: input.heartRateBpm ?? null,
    };
  }

  /** Advance by real elapsed time, running as many fixed ticks as fit. */
  advance(elapsedSeconds: number): void {
    if (!(elapsedSeconds > 0)) return;
    this.#pendingS = Math.min(this.#pendingS + elapsedSeconds, this.#maxCatchUpS);
    const due = Math.floor(this.#pendingS * this.tickHz + 1e-9);
    for (let i = 0; i < due; i++) this.tick();
    this.#pendingS = Math.max(0, this.#pendingS - due * this.#dt);
  }

  /** Advance by exactly one fixed time step. */
  tick(): void {
    if (this.#status === 'ready' || this.#status === 'finished') return;
    this.#ticks++;

    if (this.#status === 'paused') {
      if (this.#pauseReason === 'auto' && this.#input.powerW > 0) this.#leavePause();
      else return;
    }

    const previousDistance = this.#distanceM;
    const from = this.#positionAt(previousDistance);
    const grade = gradeAt(this.course, from);
    this.#speedMps = stepSpeed(this.#params, this.#speedMps, this.#input.powerW, grade, this.#dt);
    const step = this.#speedMps * this.#dt;
    if (this.#loop) {
      this.#distanceM = previousDistance + step;
      this.#ascentM += this.#ascentAlongLoop(from, step);
    } else {
      this.#distanceM = Math.min(this.course.lengthM, previousDistance + step);
      this.#ascentM += ascentBetween(this.course, previousDistance, this.#distanceM);
    }
    this.#workJ += this.#input.powerW * this.#dt;
    this.#movingTicks++;

    this.#samplePowerSum += this.#input.powerW;
    this.#sampleTicks++;
    if (this.#sampleTicks === this.tickHz) this.#flushSample();

    if (!this.#loop && !this.#openEnded && this.#distanceM >= this.course.lengthM) {
      this.finish();
    } else if (this.#autoPause && this.#input.powerW === 0 && this.#speedMps === 0) {
      this.#enterPause('auto');
    }
  }

  /** Climbing over `lengthM` metres from `fromM`, wrapping at the end of the course. */
  #ascentAlongLoop(fromM: number, lengthM: number): number {
    const courseM = this.course.lengthM;
    const endM = fromM + lengthM;
    if (endM <= courseM) return ascentBetween(this.course, fromM, endM);
    // Wrapped at least once: the rest of this lap, any full laps, then the start of the next.
    const fullLaps = Math.floor(endM / courseM) - 1;
    return (
      ascentBetween(this.course, fromM, courseM) +
      fullLaps * ascentBetween(this.course, 0, courseM) +
      ascentBetween(this.course, 0, endM % courseM)
    );
  }

  #enterPause(reason: 'user' | 'auto'): void {
    this.#flushSample();
    this.#status = 'paused';
    this.#pauseReason = reason;
    this.#speedMps = 0;
    this.#addEvent('pause', reason);
  }

  #leavePause(): void {
    const reason = this.#pauseReason ?? undefined;
    this.#status = 'riding';
    this.#pauseReason = null;
    this.#addEvent('resume', reason);
  }

  #addEvent(type: RideEvent['type'], reason?: 'user' | 'auto'): void {
    const event: RideEvent = { type, elapsedS: this.#ticks / this.tickHz };
    if (reason) event.reason = reason;
    this.#events.push(event);
  }

  /** Write the sample in progress, if any. Partial seconds occur before a pause or the finish. */
  #flushSample(): void {
    if (this.#sampleTicks === 0) return;
    this.#samples.push({
      elapsedS: this.#ticks / this.tickHz,
      distanceM: this.#distanceM,
      positionM: this.#positionAt(this.#distanceM),
      speedMps: this.#speedMps,
      elevationM: elevationAt(this.course, this.#positionAt(this.#distanceM)),
      grade: gradeAt(this.course, this.#positionAt(this.#distanceM)),
      powerW: this.#samplePowerSum / this.#sampleTicks,
      cadenceRpm: this.#input.cadenceRpm,
      heartRateBpm: this.#input.heartRateBpm,
    });
    this.#sampleTicks = 0;
    this.#samplePowerSum = 0;
  }
}

export interface RideSummary {
  elapsedS: number;
  movingS: number;
  distanceM: number;
  ascentM: number;
  avgSpeedMps: number;
  avgPowerW: number;
  maxPowerW: number;
  workKJ: number;
}

/**
 * Highest mean power over `windowS` consecutive one-second samples, or null if the ride is
 * shorter than that. Samples cut short by a pause count as a full second, which is close enough
 * for windows of a minute or more.
 */
export function bestAveragePowerW(samples: readonly RideSample[], windowS: number): number | null {
  const window = Math.round(windowS);
  if (window < 1 || samples.length < window) return null;
  let sum = 0;
  let best = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i]!.powerW;
    if (i >= window) sum -= samples[i - window]!.powerW;
    if (i >= window - 1) best = Math.max(best, sum / window);
  }
  return best;
}

/** Share of the best one-minute power that a ramp test takes as FTP, as Zwift and others do. */
export const RAMP_TEST_FTP_FACTOR = 0.75;

/** FTP estimate from a ramp test: 75 % of the best one-minute power, in whole watts. */
export function rampTestFtpW(samples: readonly RideSample[]): number | null {
  const best = bestAveragePowerW(samples, 60);
  return best === null ? null : Math.round(best * RAMP_TEST_FTP_FACTOR);
}

export function summarizeRide(ride: Ride): RideSummary {
  const { elapsedS, movingS, distanceM, ascentM, workJ } = ride.state;
  return {
    elapsedS,
    movingS,
    distanceM,
    ascentM,
    avgSpeedMps: movingS > 0 ? distanceM / movingS : 0,
    avgPowerW: movingS > 0 ? workJ / movingS : 0,
    maxPowerW: ride.recording.samples.reduce((max, s) => Math.max(max, s.powerW), 0),
    workKJ: workJ / 1000,
  };
}
