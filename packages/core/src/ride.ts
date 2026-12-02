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
}

/**
 * A single ride on a course.
 *
 * The ride has no clock. The caller tells it how much time has passed with `advance`, or steps
 * it one fixed tick at a time with `tick`. Given the same sequence of calls it always produces
 * the same result.
 */
export class Ride {
  readonly course: Course;
  readonly tickHz: number;

  readonly #params: PhysicsParams;
  readonly #autoPause: boolean;
  readonly #maxCatchUpS: number;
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
    this.course = options.course;
    this.tickHz = tickHz;
    this.#dt = 1 / tickHz;
    this.#params = createPhysicsParams(options.rider, options.environment);
    this.#autoPause = options.autoPause ?? true;
    this.#maxCatchUpS = options.maxCatchUpS ?? 5;
  }

  get state(): RideState {
    return {
      status: this.#status,
      pauseReason: this.#pauseReason,
      elapsedS: this.#ticks / this.tickHz,
      movingS: this.#movingTicks / this.tickHz,
      distanceM: this.#distanceM,
      speedMps: this.#speedMps,
      elevationM: elevationAt(this.course, this.#distanceM),
      grade: gradeAt(this.course, this.#distanceM),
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
    const grade = gradeAt(this.course, previousDistance);
    this.#speedMps = stepSpeed(this.#params, this.#speedMps, this.#input.powerW, grade, this.#dt);
    this.#distanceM = Math.min(this.course.lengthM, previousDistance + this.#speedMps * this.#dt);
    this.#ascentM += ascentBetween(this.course, previousDistance, this.#distanceM);
    this.#workJ += this.#input.powerW * this.#dt;
    this.#movingTicks++;

    this.#samplePowerSum += this.#input.powerW;
    this.#sampleTicks++;
    if (this.#sampleTicks === this.tickHz) this.#flushSample();

    if (this.#distanceM >= this.course.lengthM) {
      this.finish();
    } else if (this.#autoPause && this.#input.powerW === 0 && this.#speedMps === 0) {
      this.#enterPause('auto');
    }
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
      speedMps: this.#speedMps,
      elevationM: elevationAt(this.course, this.#distanceM),
      grade: gradeAt(this.course, this.#distanceM),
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
