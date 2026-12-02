/**
 * Zwift workout files (.zwo): import and export.
 *
 * There is no official specification. Element and attribute names follow the community
 * reference generated from Zwift's own workouts (github.com/h4l/zwift-workout-file-reference).
 * Names are matched without regard to case, because real files mix `textevent` and `TextEvent`,
 * `FreeRide` and `Freeride`.
 *
 * Supported: SteadyState, SolidState, Warmup, Cooldown, Ramp, IntervalsT, FreeRide, MaxEffort,
 * text events, cadence targets, tags, and `ftpOverride` (targets in watts). Anything else is
 * listed in the import warnings rather than dropped silently. A file written by `writeZwo`
 * reads back to the same workout.
 */
import {
  type Cue,
  stepDurationS,
  validateWorkout,
  type Workout,
  WorkoutError,
  type WorkoutStep,
} from '@ohc/core';
import { escapeXml, parseXml, type XmlElement, XmlError } from './xml.ts';

export class ZwoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZwoError';
  }
}

export interface ZwoImport {
  workout: Workout;
  /** Parts of the file that were not understood, one line each, for showing to the rider. */
  warnings: string[];
}

/** Attributes known to have no meaning for a cycling workout in this app; ignored quietly. */
const QUIET = new Set([
  'pace',
  'units',
  'zone',
  'show_avg',
  'quantize',
  'flatroad',
  'textscale',
  'y',
]);

const STEP_ATTRIBUTES: Record<string, string[]> = {
  steadystate: ['duration', 'power', 'powerlow', 'powerhigh', 'cadence'],
  solidstate: ['duration', 'power', 'cadence'],
  warmup: ['duration', 'power', 'powerlow', 'powerhigh', 'cadence'],
  cooldown: ['duration', 'power', 'powerlow', 'powerhigh', 'cadence'],
  ramp: ['duration', 'power', 'powerlow', 'powerhigh', 'cadence'],
  intervalst: [
    'repeat',
    'onduration',
    'offduration',
    'onpower',
    'offpower',
    'cadence',
    'cadenceresting',
  ],
  freeride: ['duration', 'cadence'],
  maxeffort: ['duration'],
};

const CUE_ATTRIBUTES = ['timeoffset', 'message', 'duration'];

function lower(record: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) result[key.toLowerCase()] = value;
  return result;
}

class Warnings {
  readonly #counts = new Map<string, number>();
  add(message: string): void {
    this.#counts.set(message, (this.#counts.get(message) ?? 0) + 1);
  }
  list(): string[] {
    return [...this.#counts].map(([message, count]) =>
      count > 1 ? `${message} (${count} times)` : message,
    );
  }
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Read a .zwo file. `id` becomes the workout's id; `fileName` supplies a name if the file has
 * none. Throws `ZwoError` if the file is not a usable cycling workout.
 */
export function parseZwo(source: string, options: { id: string; fileName?: string }): ZwoImport {
  let root: XmlElement;
  try {
    root = parseXml(source);
  } catch (error) {
    throw new ZwoError(
      `Not a valid workout file: ${error instanceof XmlError ? error.message : String(error)}`,
    );
  }
  if (root.name.toLowerCase() !== 'workout_file') {
    throw new ZwoError('Not a Zwift workout file: the outer element is not <workout_file>.');
  }

  const warnings = new Warnings();
  const child = (name: string) => root.children.find((c) => c.name.toLowerCase() === name);

  const sport = child('sporttype')?.text.toLowerCase();
  if (sport && sport !== 'bike' && sport !== 'ride') {
    throw new ZwoError(`This is a ${sport} workout. Only cycling workouts can be imported.`);
  }
  const durationType = child('durationtype')?.text.toLowerCase();
  if (durationType && durationType !== 'time') {
    throw new ZwoError(`Workouts measured by ${durationType} are not supported, only by time.`);
  }

  const override = Number.parseFloat(child('ftpoverride')?.text ?? '');
  const ftpOverride = Number.isFinite(override) && override > 0 ? override : null;
  const powerUnit = ftpOverride === null ? 'ftp' : 'watts';
  const power = (raw: string | undefined): number | undefined => {
    if (raw === undefined) return undefined;
    const value = Number.parseFloat(raw);
    if (!Number.isFinite(value)) return undefined;
    return ftpOverride === null ? round(value, 3) : Math.round(value * ftpOverride);
  };

  const known = new Set([
    'name',
    'author',
    'description',
    'sporttype',
    'durationtype',
    'tags',
    'ftpoverride',
    'workout',
  ]);
  for (const c of root.children) {
    if (!known.has(c.name.toLowerCase())) warnings.add(`Ignored <${c.name}>`);
  }

  const body = child('workout');
  if (!body) throw new ZwoError('The file has no <workout> section.');

  const steps: WorkoutStep[] = [];
  /** Text events placed directly in <workout>, timed from the start of the workout. */
  const looseCues: Cue[] = [];

  for (const element of body.children) {
    const name = element.name.toLowerCase();
    if (name === 'textevent') {
      const cue = readCue(element, warnings);
      if (cue) looseCues.push(cue);
      continue;
    }
    const attributes = lower(element.attributes);
    const supported = STEP_ATTRIBUTES[name];
    if (!supported) {
      const durationS = readDuration(attributes.duration);
      if (durationS !== undefined) {
        warnings.add(`<${element.name}> is not supported and was replaced by free riding`);
        steps.push({ type: 'free', durationS });
      } else {
        warnings.add(`Ignored <${element.name}>`);
      }
      continue;
    }
    for (const key of Object.keys(element.attributes)) {
      const k = key.toLowerCase();
      if (!supported.includes(k) && !QUIET.has(k)) {
        warnings.add(`Ignored attribute ${key} on <${element.name}>`);
      }
    }

    const step = readStep(name, element.name, attributes, power, warnings);
    if (!step) continue;

    const cues: Cue[] = [];
    for (const nested of element.children) {
      if (nested.name.toLowerCase() === 'textevent') {
        const cue = readCue(nested, warnings);
        if (cue) cues.push(cue);
      } else {
        warnings.add(`Ignored <${nested.name}> inside <${element.name}>`);
      }
    }
    if (cues.length > 0) step.cues = cues;
    steps.push(step);
  }

  attachLooseCues(steps, looseCues);

  const tags = (child('tags')?.children ?? [])
    .filter((t) => t.name.toLowerCase() === 'tag')
    .map((t) => lower(t.attributes).name?.trim())
    .filter((t): t is string => !!t);

  const fallbackName = options.fileName?.replace(/\.zwo$/i, '').trim();
  try {
    const workout = validateWorkout({
      version: 1,
      id: options.id,
      name: child('name')?.text || fallbackName || 'Imported workout',
      description: child('description')?.text ?? '',
      author: child('author')?.text ?? '',
      tags,
      powerUnit,
      steps,
    });
    if (workout.steps.length === 0)
      throw new ZwoError('The workout has no steps that can be ridden.');
    return { workout, warnings: warnings.list() };
  } catch (error) {
    if (error instanceof WorkoutError)
      throw new ZwoError(`The workout has a value out of range (${error.message}).`);
    throw error;
  }
}

function readDuration(raw: string | undefined, min = 1): number | undefined {
  if (raw === undefined) return undefined;
  const value = Math.round(Number.parseFloat(raw));
  return Number.isFinite(value) && value >= min ? value : undefined;
}

function readCadence(raw: string | undefined, warnings: Warnings): number | undefined {
  if (raw === undefined) return undefined;
  const value = Math.round(Number.parseFloat(raw));
  if (Number.isFinite(value) && value >= 20 && value <= 200) return value;
  warnings.add(`Ignored a cadence of ${raw}`);
  return undefined;
}

function readStep(
  name: string,
  displayName: string,
  a: Record<string, string>,
  power: (raw: string | undefined) => number | undefined,
  warnings: Warnings,
): WorkoutStep | null {
  const missing = (what: string) => {
    warnings.add(`Skipped a <${displayName}> without ${what}`);
    return null;
  };
  const withCadence = <T extends WorkoutStep>(step: T, key: string, raw: string | undefined): T => {
    const cadence = readCadence(raw, warnings);
    if (cadence !== undefined) (step as unknown as Record<string, unknown>)[key] = cadence;
    return step;
  };

  if (name === 'intervalst') {
    const repeat = readDuration(a.repeat) ?? 1;
    const onDurationS = readDuration(a.onduration);
    const offDurationS = readDuration(a.offduration, 0) ?? 0;
    const onPower = power(a.onpower);
    const offPower = power(a.offpower);
    if (onDurationS === undefined) return missing('OnDuration');
    if (onPower === undefined) return missing('OnPower');
    if (offPower === undefined && offDurationS > 0) return missing('OffPower');
    const step: WorkoutStep = {
      type: 'intervals',
      repeat,
      onDurationS,
      offDurationS,
      onPower,
      offPower: offPower ?? onPower,
    };
    withCadence(step, 'onCadenceRpm', a.cadence);
    return withCadence(step, 'offCadenceRpm', a.cadenceresting);
  }

  const durationS = readDuration(a.duration);
  if (durationS === undefined) return missing('a Duration');

  switch (name) {
    case 'freeride':
      return withCadence({ type: 'free', durationS }, 'cadenceRpm', a.cadence);
    case 'maxeffort':
      return { type: 'free', durationS, maxEffort: true };
    case 'warmup':
    case 'cooldown':
    case 'ramp': {
      const from = power(a.powerlow) ?? power(a.power);
      const to = power(a.powerhigh) ?? power(a.power);
      if (from === undefined || to === undefined) return missing('PowerLow and PowerHigh');
      const step: WorkoutStep = { type: 'ramp', durationS, from, to };
      if (name !== 'ramp') step.role = name === 'warmup' ? 'warmup' : 'cooldown';
      return withCadence(step, 'cadenceRpm', a.cadence);
    }
    default: {
      // SteadyState and SolidState.
      let value = power(a.power);
      if (value === undefined) {
        const low = power(a.powerlow);
        const high = power(a.powerhigh);
        if (low === undefined || high === undefined) return missing('Power');
        value = round((low + high) / 2, 3);
        warnings.add(`A <${displayName}> with a power range uses the middle of the range`);
      }
      return withCadence({ type: 'steady', durationS, power: value }, 'cadenceRpm', a.cadence);
    }
  }
}

function readCue(element: XmlElement, warnings: Warnings): Cue | null {
  const a = lower(element.attributes);
  for (const key of Object.keys(element.attributes)) {
    const k = key.toLowerCase();
    if (!CUE_ATTRIBUTES.includes(k) && !QUIET.has(k))
      warnings.add(`Ignored attribute ${key} on text events`);
  }
  const text = a.message?.trim();
  if (!text) return null;
  if (a.timeoffset === undefined && a.distoffset !== undefined) {
    warnings.add('Skipped text events placed by distance');
    return null;
  }
  const offsetS = readDuration(a.timeoffset ?? '0', 0) ?? 0;
  const cue: Cue = { offsetS, text: text.slice(0, 500) };
  const durationS = Number.parseFloat(a.duration ?? '');
  if (Number.isFinite(durationS) && durationS > 0 && durationS <= 3600) cue.durationS = durationS;
  return cue;
}

/** Move cues timed from the workout start onto the step they fall in. */
function attachLooseCues(steps: WorkoutStep[], cues: Cue[]): void {
  if (steps.length === 0) return;
  for (const cue of cues) {
    let start = 0;
    let index = 0;
    while (index < steps.length - 1 && cue.offsetS >= start + stepDurationS(steps[index]!)) {
      start += stepDurationS(steps[index]!);
      index++;
    }
    const step = steps[index]!;
    (step.cues ??= []).push({ ...cue, offsetS: cue.offsetS - start });
  }
  for (const step of steps) step.cues?.sort((a, b) => a.offsetS - b.offsetS);
}

// ---------------------------------------------------------------------------------------------
// Export

function num(value: number): string {
  return String(round(value, 4));
}

/**
 * Write a workout as a .zwo file. Targets in watts are written with `ftpOverride` 100, as the
 * format expects: a power of 2.5 then means 250 W.
 */
export function writeZwo(workout: Workout): string {
  const watts = workout.powerUnit === 'watts';
  const p = (value: number) => num(watts ? value / 100 : value);
  const lines: string[] = ['<workout_file>'];
  const tag = (name: string, value: string) =>
    lines.push(`    <${name}>${escapeXml(value)}</${name}>`);

  tag('author', workout.author);
  tag('name', workout.name);
  tag('description', workout.description);
  tag('sportType', 'bike');
  if (watts) tag('ftpOverride', '100');
  if (workout.tags.length > 0) {
    lines.push('    <tags>');
    for (const t of workout.tags) lines.push(`        <tag name="${escapeXml(t)}"/>`);
    lines.push('    </tags>');
  }
  lines.push('    <workout>');

  for (const step of workout.steps) {
    const attributes: [string, string][] = [];
    let element: string;
    switch (step.type) {
      case 'steady':
        element = 'SteadyState';
        attributes.push(['Duration', num(step.durationS)], ['Power', p(step.power)]);
        if (step.cadenceRpm !== undefined) attributes.push(['Cadence', num(step.cadenceRpm)]);
        break;
      case 'ramp':
        element =
          step.role === 'warmup' ? 'Warmup' : step.role === 'cooldown' ? 'Cooldown' : 'Ramp';
        attributes.push(
          ['Duration', num(step.durationS)],
          ['PowerLow', p(step.from)],
          ['PowerHigh', p(step.to)],
        );
        if (step.cadenceRpm !== undefined) attributes.push(['Cadence', num(step.cadenceRpm)]);
        break;
      case 'intervals':
        element = 'IntervalsT';
        attributes.push(
          ['Repeat', num(step.repeat)],
          ['OnDuration', num(step.onDurationS)],
          ['OffDuration', num(step.offDurationS)],
          ['OnPower', p(step.onPower)],
          ['OffPower', p(step.offPower)],
        );
        if (step.onCadenceRpm !== undefined) attributes.push(['Cadence', num(step.onCadenceRpm)]);
        if (step.offCadenceRpm !== undefined)
          attributes.push(['CadenceResting', num(step.offCadenceRpm)]);
        break;
      case 'free':
        // MaxEffort has no cadence in the format.
        element = step.maxEffort ? 'MaxEffort' : 'FreeRide';
        attributes.push(['Duration', num(step.durationS)]);
        if (!step.maxEffort && step.cadenceRpm !== undefined)
          attributes.push(['Cadence', num(step.cadenceRpm)]);
        break;
    }
    const open = `        <${element} ${attributes.map(([k, v]) => `${k}="${v}"`).join(' ')}`;
    if (!step.cues?.length) {
      lines.push(`${open}/>`);
      continue;
    }
    lines.push(`${open}>`);
    for (const cue of step.cues) {
      const duration = cue.durationS === undefined ? '' : ` duration="${num(cue.durationS)}"`;
      lines.push(
        `            <textevent timeoffset="${num(cue.offsetS)}" message="${escapeXml(cue.text)}"${duration}/>`,
      );
    }
    lines.push(`        </${element}>`);
  }

  lines.push('    </workout>', '</workout_file>', '');
  return lines.join('\n');
}
