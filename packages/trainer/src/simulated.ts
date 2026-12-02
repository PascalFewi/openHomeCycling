import type {
  ConnectionState,
  Trainer,
  TrainerCapabilities,
  TrainerMeasurement,
} from './trainer.ts';

/** What a simulated rider can see when deciding how hard to pedal. */
export interface RiderContext {
  /** Seconds since the trainer started. */
  timeS: number;
  /** Grade the trainer is simulating, as a fraction. Zero in ERG mode. */
  grade: number;
}

export interface RiderEffort {
  powerW: number;
  cadenceRpm: number;
}

/** A model of the person on the bike. Must be a pure function of its context. */
export type SimulatedRider = (context: RiderContext) => RiderEffort;

/** Pedals at a constant power. */
export function steadyRider(powerW: number, cadenceRpm = 90): SimulatedRider {
  return () => ({ powerW, cadenceRpm });
}

export interface PowerSegment {
  durationS: number;
  powerW: number;
  cadenceRpm?: number;
}

/** Follows a list of power segments in order, then stops pedalling. */
export function scriptedRider(segments: readonly PowerSegment[]): SimulatedRider {
  for (const [index, segment] of segments.entries()) {
    if (!(segment.durationS > 0) || !(segment.powerW >= 0)) {
      throw new RangeError(`Power segment ${index} needs a positive duration and a power of 0+`);
    }
  }
  return ({ timeS }) => {
    let end = 0;
    for (const segment of segments) {
      end += segment.durationS;
      if (timeS < end) {
        const cadenceRpm = segment.cadenceRpm ?? (segment.powerW > 0 ? 90 : 0);
        return { powerW: segment.powerW, cadenceRpm };
      }
    }
    return { powerW: 0, cadenceRpm: 0 };
  };
}

export interface GradientRiderOptions {
  /** Power on flat road. */
  flatPowerW: number;
  /** Extra power per percent of grade; the rider pushes harder uphill and eases off downhill. */
  wattsPerGradePercent?: number;
  maxPowerW?: number;
}

/** Responds to the road the way people tend to: harder uphill, easier downhill. */
export function gradientRider(options: GradientRiderOptions): SimulatedRider {
  const { flatPowerW, wattsPerGradePercent = 15, maxPowerW = flatPowerW * 1.6 } = options;
  return ({ grade }) => {
    const gradePercent = grade * 100;
    const powerW = clamp(flatPowerW + wattsPerGradePercent * gradePercent, 0, maxPowerW);
    const cadenceRpm = powerW > 0 ? clamp(90 - 3 * gradePercent, 60, 100) : 0;
    return { powerW, cadenceRpm };
  };
}

export interface SimulatedTrainerOptions {
  rider: SimulatedRider;
  /**
   * Time constant in seconds with which measured power follows a change in effort or ERG
   * target. Zero means instant. Default 1.
   */
  responseTimeS?: number;
  heartRateBpm?: number | null;
}

/**
 * A trainer with a simulated rider on it, for tests, development and trying the app without
 * hardware.
 *
 * Like the engine it has no clock: the caller moves time forward with `step`. Each step emits
 * one measurement.
 */
export class SimulatedTrainer implements Trainer {
  readonly name = 'Simulated trainer';
  readonly capabilities: TrainerCapabilities = {
    simulation: true,
    erg: true,
    powerRange: { minW: 0, maxW: 2000, incrementW: 1 },
  };

  readonly #connectionListeners = new Set<(state: ConnectionState) => void>();
  #connectionState: ConnectionState = 'connected';

  readonly #rider: SimulatedRider;
  readonly #responseTimeS: number;
  readonly #heartRateBpm: number | null;
  readonly #listeners = new Set<(measurement: TrainerMeasurement) => void>();

  #timeS = 0;
  #powerW = 0;
  #grade = 0;
  #targetPowerW: number | null = null;

  constructor(options: SimulatedTrainerOptions) {
    this.#rider = options.rider;
    this.#responseTimeS = options.responseTimeS ?? 1;
    this.#heartRateBpm = options.heartRateBpm ?? null;
  }

  /** The grade last set, or zero in ERG mode. Lets tests check what the app sent. */
  get grade(): number {
    return this.#grade;
  }

  /** The ERG target, or null in simulation mode. */
  get targetPowerW(): number | null {
    return this.#targetPowerW;
  }

  onMeasurement(listener: (measurement: TrainerMeasurement) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** A simulated trainer is connected from the start. */
  get connectionState(): ConnectionState {
    return this.#connectionState;
  }

  onConnectionChange(listener: (state: ConnectionState) => void): () => void {
    this.#connectionListeners.add(listener);
    return () => {
      this.#connectionListeners.delete(listener);
    };
  }

  disconnect(): Promise<void> {
    if (this.#connectionState !== 'disconnected') {
      this.#connectionState = 'disconnected';
      for (const listener of this.#connectionListeners) listener('disconnected');
    }
    return Promise.resolve();
  }

  setGrade(grade: number): Promise<void> {
    this.#grade = grade;
    this.#targetPowerW = null;
    return Promise.resolve();
  }

  setTargetPower(powerW: number): Promise<void> {
    this.#targetPowerW = Math.max(0, powerW);
    this.#grade = 0;
    return Promise.resolve();
  }

  /** Move time forward and emit a measurement. */
  step(dtSeconds: number): TrainerMeasurement {
    if (!(dtSeconds > 0)) throw new RangeError('dtSeconds must be positive');
    const effort = this.#rider({ timeS: this.#timeS, grade: this.#grade });
    this.#timeS += dtSeconds;

    // In ERG mode the trainer sets the power, but only while the rider is turning the pedals.
    const pedalling = effort.powerW > 0 && effort.cadenceRpm > 0;
    const goalW = this.#targetPowerW !== null && pedalling ? this.#targetPowerW : effort.powerW;

    const blend = this.#responseTimeS > 0 ? 1 - Math.exp(-dtSeconds / this.#responseTimeS) : 1;
    this.#powerW += (goalW - this.#powerW) * blend;
    // An exponential approach never reaches zero; snap so a stopped rider reads as stopped.
    if (goalW === 0 && this.#powerW < 1) this.#powerW = 0;

    const measurement: TrainerMeasurement = {
      powerW: this.#powerW,
      cadenceRpm: pedalling ? effort.cadenceRpm : 0,
      heartRateBpm: this.#heartRateBpm,
    };
    for (const listener of this.#listeners) listener(measurement);
    return measurement;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
