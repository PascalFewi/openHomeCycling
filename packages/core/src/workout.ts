/**
 * Structured workouts: the data model, validation, and the expanded timeline the player and the
 * graphs work from.
 *
 * A workout is a list of steps. Power targets are numbers in one unit for the whole workout:
 * either a fraction of the rider's FTP (0.75 = 75 %) or absolute watts. Mixing both in one
 * workout is not needed by any format we exchange with, and keeps the builder simple.
 */

export const WORKOUT_VERSION = 1;

export type PowerUnit = 'ftp' | 'watts';

/** A text message shown during a step, `offsetS` seconds after the step starts. */
export interface Cue {
  offsetS: number;
  text: string;
  /** How long to show it. Default 10 s. */
  durationS?: number;
}

interface StepCommon {
  cues?: Cue[];
}

/** Hold one power. */
export interface SteadyStep extends StepCommon {
  type: 'steady';
  durationS: number;
  power: number;
  cadenceRpm?: number;
}

/** Change power linearly from `from` to `to`. Warm-ups and cool-downs are ramps with a role. */
export interface RampStep extends StepCommon {
  type: 'ramp';
  durationS: number;
  from: number;
  to: number;
  role?: 'warmup' | 'cooldown';
  cadenceRpm?: number;
}

/** `repeat` times an on part followed by an off part. */
export interface IntervalsStep extends StepCommon {
  type: 'intervals';
  repeat: number;
  onDurationS: number;
  offDurationS: number;
  onPower: number;
  offPower: number;
  onCadenceRpm?: number;
  offCadenceRpm?: number;
}

/**
 * No power target: the trainer follows the road. `maxEffort` marks an all-out effort, for
 * example a sprint, which the HUD labels differently.
 */
export interface FreeStep extends StepCommon {
  type: 'free';
  durationS: number;
  maxEffort?: boolean;
  cadenceRpm?: number;
}

export type WorkoutStep = SteadyStep | RampStep | IntervalsStep | FreeStep;

export interface Workout {
  version: typeof WORKOUT_VERSION;
  id: string;
  name: string;
  description: string;
  author: string;
  tags: string[];
  powerUnit: PowerUnit;
  steps: WorkoutStep[];
  /** Set on fitness tests whose result the app can compute, such as the ramp test. */
  test?: 'ramp';
}

export const WORKOUT_LIMITS = {
  /** Longest single step or part, in seconds: six hours. */
  maxDurationS: 6 * 3600,
  maxRepeat: 100,
  maxSteps: 500,
  /** Highest target as a fraction of FTP. */
  maxFtpFraction: 5,
  maxWatts: 3000,
  minCadenceRpm: 20,
  maxCadenceRpm: 200,
  maxTextLength: 2000,
} as const;

export class WorkoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkoutError';
  }
}

/** Duration of one step, in seconds. */
export function stepDurationS(step: WorkoutStep): number {
  return step.type === 'intervals'
    ? step.repeat * (step.onDurationS + step.offDurationS)
    : step.durationS;
}

export function workoutDurationS(workout: Pick<Workout, 'steps'>): number {
  return workout.steps.reduce((total, step) => total + stepDurationS(step), 0);
}

/**
 * One stretch of the workout with a single target shape. Interval steps expand into one segment
 * per on and off part.
 */
export interface WorkoutSegment {
  index: number;
  stepIndex: number;
  startS: number;
  durationS: number;
  /** Target at the start and the end, in the workout's unit. Null on a free step. */
  from: number | null;
  to: number | null;
  cadenceRpm: number | null;
  kind: 'steady' | 'ramp' | 'warmup' | 'cooldown' | 'on' | 'off' | 'free' | 'maxEffort';
  /** For interval parts: which repetition, from 1. */
  repetition?: number;
}

/** Expand steps into segments with start times. Zero-length parts are left out. */
export function workoutSegments(workout: Pick<Workout, 'steps'>): WorkoutSegment[] {
  const segments: WorkoutSegment[] = [];
  let startS = 0;
  const add = (segment: Omit<WorkoutSegment, 'index' | 'startS'>) => {
    if (segment.durationS <= 0) return;
    segments.push({ ...segment, index: segments.length, startS });
    startS += segment.durationS;
  };
  workout.steps.forEach((step, stepIndex) => {
    switch (step.type) {
      case 'steady':
        add({
          stepIndex,
          durationS: step.durationS,
          from: step.power,
          to: step.power,
          cadenceRpm: step.cadenceRpm ?? null,
          kind: 'steady',
        });
        break;
      case 'ramp':
        add({
          stepIndex,
          durationS: step.durationS,
          from: step.from,
          to: step.to,
          cadenceRpm: step.cadenceRpm ?? null,
          kind: step.role ?? 'ramp',
        });
        break;
      case 'intervals':
        for (let repetition = 1; repetition <= step.repeat; repetition++) {
          add({
            stepIndex,
            durationS: step.onDurationS,
            from: step.onPower,
            to: step.onPower,
            cadenceRpm: step.onCadenceRpm ?? null,
            kind: 'on',
            repetition,
          });
          add({
            stepIndex,
            durationS: step.offDurationS,
            from: step.offPower,
            to: step.offPower,
            cadenceRpm: step.offCadenceRpm ?? null,
            kind: 'off',
            repetition,
          });
        }
        break;
      case 'free':
        add({
          stepIndex,
          durationS: step.durationS,
          from: null,
          to: null,
          cadenceRpm: step.cadenceRpm ?? null,
          kind: step.maxEffort ? 'maxEffort' : 'free',
        });
        break;
    }
  });
  return segments;
}

/** Target of a segment `offsetS` seconds into it, in the workout's unit. Null on free steps. */
export function segmentTarget(segment: WorkoutSegment, offsetS: number): number | null {
  if (segment.from === null || segment.to === null) return null;
  const t = Math.max(0, Math.min(1, offsetS / segment.durationS));
  return segment.from + (segment.to - segment.from) * t;
}

/** Convert a target in the workout's unit to watts. */
export function toWatts(value: number, unit: PowerUnit, ftpW: number): number {
  return unit === 'ftp' ? value * ftpW : value;
}

/** Convert a target in the workout's unit to a fraction of FTP. */
export function toFtpFraction(value: number, unit: PowerUnit, ftpW: number): number {
  return unit === 'ftp' ? value : value / ftpW;
}

export interface WorkoutStats {
  durationS: number;
  /** Normalised power of the planned targets, as a fraction of FTP. Free steps count as 50 %. */
  intensityFactor: number;
  /**
   * Training load on the familiar scale where one hour at FTP is 100. An estimate from the
   * planned targets.
   */
  load: number;
}

/** Share of FTP assumed for free-ride steps when estimating load. */
const FREE_RIDE_INTENSITY = 0.5;

/**
 * Duration, intensity and load of the planned workout, computed the usual way: a 30-second
 * rolling average of the target, raised to the fourth power, averaged, fourth root.
 */
export function workoutStats(
  workout: Pick<Workout, 'steps' | 'powerUnit'>,
  ftpW: number,
): WorkoutStats {
  const segments = workoutSegments(workout);
  const durationS = segments.reduce((sum, s) => sum + s.durationS, 0);
  if (durationS === 0 || !(ftpW > 0)) return { durationS, intensityFactor: 0, load: 0 };

  // Per-second intensity, sampled at the middle of each second.
  const seconds = Math.ceil(durationS);
  const intensity = new Float64Array(seconds);
  let segment = 0;
  for (let i = 0; i < seconds; i++) {
    const t = i + 0.5;
    while (
      segment < segments.length - 1 &&
      t >= segments[segment]!.startS + segments[segment]!.durationS
    ) {
      segment++;
    }
    const current = segments[segment]!;
    const target = segmentTarget(current, t - current.startS);
    intensity[i] =
      target === null ? FREE_RIDE_INTENSITY : toFtpFraction(target, workout.powerUnit, ftpW);
  }

  const window = Math.min(30, seconds);
  let rolling = 0;
  let sumFourth = 0;
  for (let i = 0; i < seconds; i++) {
    rolling += intensity[i]!;
    if (i >= window) rolling -= intensity[i - window]!;
    const average = rolling / Math.min(i + 1, window);
    sumFourth += average ** 4;
  }
  const intensityFactor = (sumFourth / seconds) ** 0.25;
  const load = ((durationS * intensityFactor ** 2) / 3600) * 100;
  return { durationS, intensityFactor, load };
}

/** Power zone 1 to 6 for a fraction of FTP, using the common seven-zone model capped at 6. */
export function powerZone(ftpFraction: number): 1 | 2 | 3 | 4 | 5 | 6 {
  if (ftpFraction < 0.56) return 1;
  if (ftpFraction < 0.76) return 2;
  if (ftpFraction < 0.91) return 3;
  if (ftpFraction < 1.06) return 4;
  if (ftpFraction < 1.21) return 5;
  return 6;
}

export const WORKOUT_FOCUSES = [
  'recovery',
  'endurance',
  'tempo',
  'sweet-spot',
  'threshold',
  'vo2max',
  'anaerobic',
  'test',
] as const;

/** What a workout mainly trains. Used to filter the library. */
export type WorkoutFocus = (typeof WORKOUT_FOCUSES)[number];

/** Upper bounds of the training bands, as fractions of FTP; anything above is anaerobic. */
const FOCUS_BANDS: readonly [WorkoutFocus, number][] = [
  ['recovery', 0.56],
  ['endurance', 0.76],
  ['tempo', 0.88],
  ['sweet-spot', 0.95],
  ['threshold', 1.06],
  ['vo2max', 1.21],
];

/** Intensity assumed for an all-out effort, which has no target. */
const MAX_EFFORT_INTENSITY = 1.5;

function focusBand(ftpFraction: number): WorkoutFocus {
  for (const [focus, below] of FOCUS_BANDS) if (ftpFraction < below) return focus;
  return 'anaerobic';
}

/**
 * The band that contributes most of the workout's load, so ten minutes of sprints in an hour of
 * easy riding count as sprints. Each second is weighted by its intensity to the fourth power, as
 * in the load estimate. Warm-up and cool-down do not count unless they are all there is, and
 * free riding never counts. A fitness test is its own focus.
 */
export function workoutFocus(
  workout: Pick<Workout, 'steps' | 'powerUnit' | 'test'>,
  ftpW: number,
): WorkoutFocus {
  if (workout.test) return 'test';
  const all = workoutSegments(workout);
  const main = all.filter((s) => s.kind !== 'warmup' && s.kind !== 'cooldown');
  const weight = new Map<WorkoutFocus, number>();
  for (const segment of main.length > 0 ? main : all) {
    if (segment.kind === 'free') continue;
    const seconds = Math.max(1, Math.round(segment.durationS));
    for (let i = 0; i < seconds; i++) {
      const target = segmentTarget(segment, ((i + 0.5) / seconds) * segment.durationS);
      const intensity =
        target === null ? MAX_EFFORT_INTENSITY : toFtpFraction(target, workout.powerUnit, ftpW);
      const band = focusBand(intensity);
      weight.set(band, (weight.get(band) ?? 0) + (segment.durationS / seconds) * intensity ** 4);
    }
  }
  let best: WorkoutFocus = 'endurance';
  let bestWeight = 0;
  for (const [band, value] of weight) {
    if (value > bestWeight) [best, bestWeight] = [band, value];
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Validation

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(path: string, message: string): never {
  throw new WorkoutError(`${path}: ${message}`);
}

function text(
  value: unknown,
  path: string,
  {
    optional = false,
    max = WORKOUT_LIMITS.maxTextLength as number,
  }: { optional?: boolean; max?: number } = {},
): string {
  if (value === undefined && optional) return '';
  if (typeof value !== 'string') fail(path, 'must be text');
  if (value.length > max) fail(path, `must be at most ${max} characters`);
  return value;
}

function number(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'must be a number');
  if (value < min || value > max) fail(path, `must be between ${min} and ${max}`);
  return value;
}

function duration(value: unknown, path: string, min = 1): number {
  return number(value, path, min, WORKOUT_LIMITS.maxDurationS);
}

function optionalCadence(value: unknown, path: string): number | undefined {
  if (value === undefined) return undefined;
  return number(value, path, WORKOUT_LIMITS.minCadenceRpm, WORKOUT_LIMITS.maxCadenceRpm);
}

function cues(value: unknown, path: string): Cue[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) fail(path, 'must be a list');
  return value.map((item: unknown, i) => {
    const p = `${path}[${i}]`;
    if (!isObject(item)) fail(p, 'must be an object');
    const cue: Cue = {
      offsetS: number(
        item.offsetS,
        `${p}.offsetS`,
        0,
        WORKOUT_LIMITS.maxDurationS * WORKOUT_LIMITS.maxRepeat,
      ),
      text: text(item.text, `${p}.text`, { max: 500 }),
    };
    if (item.durationS !== undefined)
      cue.durationS = number(item.durationS, `${p}.durationS`, 0, 3600);
    return cue;
  });
}

/** Copy only defined optional fields, so a validated workout has no `undefined` keys. */
function withOptional<T extends object>(base: T, optional: Record<string, unknown>): T {
  const result = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) result[key] = value;
  }
  return result as T;
}

function step(value: unknown, path: string, unit: PowerUnit): WorkoutStep {
  if (!isObject(value)) fail(path, 'must be an object');
  const maxPower = unit === 'ftp' ? WORKOUT_LIMITS.maxFtpFraction : WORKOUT_LIMITS.maxWatts;
  const power = (v: unknown, p: string) => number(v, p, 0, maxPower);
  const common = { cues: cues(value.cues, `${path}.cues`) };
  switch (value.type) {
    case 'steady':
      return withOptional<SteadyStep>(
        {
          type: 'steady',
          durationS: duration(value.durationS, `${path}.durationS`),
          power: power(value.power, `${path}.power`),
        },
        { cadenceRpm: optionalCadence(value.cadenceRpm, `${path}.cadenceRpm`), ...common },
      );
    case 'ramp': {
      const role = value.role;
      if (role !== undefined && role !== 'warmup' && role !== 'cooldown') {
        fail(`${path}.role`, 'must be "warmup" or "cooldown"');
      }
      return withOptional<RampStep>(
        {
          type: 'ramp',
          durationS: duration(value.durationS, `${path}.durationS`),
          from: power(value.from, `${path}.from`),
          to: power(value.to, `${path}.to`),
        },
        { role, cadenceRpm: optionalCadence(value.cadenceRpm, `${path}.cadenceRpm`), ...common },
      );
    }
    case 'intervals':
      return withOptional<IntervalsStep>(
        {
          type: 'intervals',
          repeat: Math.round(number(value.repeat, `${path}.repeat`, 1, WORKOUT_LIMITS.maxRepeat)),
          onDurationS: duration(value.onDurationS, `${path}.onDurationS`),
          offDurationS: duration(value.offDurationS, `${path}.offDurationS`, 0),
          onPower: power(value.onPower, `${path}.onPower`),
          offPower: power(value.offPower, `${path}.offPower`),
        },
        {
          onCadenceRpm: optionalCadence(value.onCadenceRpm, `${path}.onCadenceRpm`),
          offCadenceRpm: optionalCadence(value.offCadenceRpm, `${path}.offCadenceRpm`),
          ...common,
        },
      );
    case 'free':
      if (value.maxEffort !== undefined && typeof value.maxEffort !== 'boolean') {
        fail(`${path}.maxEffort`, 'must be true or false');
      }
      return withOptional<FreeStep>(
        { type: 'free', durationS: duration(value.durationS, `${path}.durationS`) },
        {
          maxEffort: value.maxEffort === true ? true : undefined,
          cadenceRpm: optionalCadence(value.cadenceRpm, `${path}.cadenceRpm`),
          ...common,
        },
      );
    default:
      fail(`${path}.type`, 'must be steady, ramp, intervals or free');
  }
}

/**
 * Check that a value is a valid workout and return a clean copy. Use on anything that comes
 * from storage, a file or the network. Throws `WorkoutError` naming the first problem.
 */
export function validateWorkout(value: unknown): Workout {
  if (!isObject(value)) fail('workout', 'must be an object');
  if (value.version !== WORKOUT_VERSION) fail('version', `must be ${WORKOUT_VERSION}`);
  const unit = value.powerUnit;
  if (unit !== 'ftp' && unit !== 'watts') fail('powerUnit', 'must be "ftp" or "watts"');
  if (!Array.isArray(value.steps)) fail('steps', 'must be a list');
  if (value.steps.length > WORKOUT_LIMITS.maxSteps) {
    fail('steps', `must have at most ${WORKOUT_LIMITS.maxSteps} entries`);
  }
  const tags = value.tags === undefined ? [] : value.tags;
  if (!Array.isArray(tags)) fail('tags', 'must be a list');
  if (value.test !== undefined && value.test !== 'ramp') fail('test', 'must be "ramp"');

  return withOptional<Workout>(
    {
      version: WORKOUT_VERSION,
      id: text(value.id, 'id', { max: 200 }),
      name: text(value.name, 'name', { max: 200 }),
      description: text(value.description, 'description', { optional: true }),
      author: text(value.author, 'author', { optional: true, max: 200 }),
      tags: tags.map((tag: unknown, i) => text(tag, `tags[${i}]`, { max: 50 })),
      powerUnit: unit,
      steps: value.steps.map((s: unknown, i) => step(s, `steps[${i}]`, unit)),
    },
    { test: value.test },
  );
}
