/** What distances, heights and weights are shown in. Everything is stored in metric units. */
export type Units = 'metric' | 'imperial';

/**
 * The rider's settings, shared by the browser (which keeps them locally) and the server (which
 * keeps them for a signed-in rider). Weight is personal: the server never shows it to anyone
 * else.
 */
export interface RiderSettings {
  riderMassKg: number;
  bikeMassKg: number;
  /** Functional threshold power in watts; workouts in % of FTP are scaled by it. */
  ftpW: number;
  /** Highest heart rate the rider reaches, if known. */
  maxHeartRateBpm: number | null;
  /** Share of the road gradient the trainer applies, 0 to 1. */
  trainerDifficulty: number;
  /** Steepest gradient sent to the trainer, as a fraction. */
  maxTrainerGrade: number;
  units: Units;
}

export const DEFAULT_SETTINGS: RiderSettings = {
  riderMassKg: 75,
  bikeMassKg: 9,
  ftpW: 200,
  maxHeartRateBpm: null,
  trainerDifficulty: 0.5,
  maxTrainerGrade: 0.15,
  units: 'metric',
};

type NumberKey = Exclude<keyof RiderSettings, 'maxHeartRateBpm' | 'units'>;

/** Accepted range of each number. */
export const SETTINGS_LIMITS: Record<
  Exclude<keyof RiderSettings, 'units'>,
  readonly [number, number]
> = {
  riderMassKg: [30, 200],
  bikeMassKg: [3, 30],
  ftpW: [50, 700],
  maxHeartRateBpm: [100, 230],
  trainerDifficulty: [0, 1],
  maxTrainerGrade: [0.02, 0.25],
};

const NUMBER_KEYS: NumberKey[] = [
  'riderMassKg',
  'bikeMassKg',
  'ftpW',
  'trainerDifficulty',
  'maxTrainerGrade',
];

export class SettingsError extends Error {
  override name = 'SettingsError';
}

function inRange(key: keyof typeof SETTINGS_LIMITS, value: unknown): value is number {
  const [min, max] = SETTINGS_LIMITS[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function fields(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/**
 * Forgiving: keep each value that is a number within its limits and use the default for
 * anything else. For what the browser stored itself, which may predate a setting.
 */
export function sanitizeSettings(value: unknown): RiderSettings {
  const input = fields(value);
  const result = { ...DEFAULT_SETTINGS };
  for (const key of NUMBER_KEYS) if (inRange(key, input[key])) result[key] = input[key];
  const maxHeartRate = input.maxHeartRateBpm;
  result.maxHeartRateBpm = inRange('maxHeartRateBpm', maxHeartRate)
    ? Math.round(maxHeartRate)
    : null;
  if (input.units === 'imperial') result.units = 'imperial';
  return result;
}

/**
 * Strict: every setting must be present and within its limits, or this throws. Unknown fields
 * are dropped. For anything sent over the network. Units may be missing: clients from before
 * they existed do not send them.
 */
export function validateSettings(value: unknown): RiderSettings {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SettingsError('Settings must be an object');
  }
  const input = fields(value);
  for (const key of NUMBER_KEYS) {
    if (!inRange(key, input[key])) {
      const [min, max] = SETTINGS_LIMITS[key];
      throw new SettingsError(`${key} must be a number from ${min} to ${max}`);
    }
  }
  if (input.maxHeartRateBpm !== null && !inRange('maxHeartRateBpm', input.maxHeartRateBpm)) {
    const [min, max] = SETTINGS_LIMITS.maxHeartRateBpm;
    throw new SettingsError(`maxHeartRateBpm must be null or a number from ${min} to ${max}`);
  }
  if (input.units !== undefined && input.units !== 'metric' && input.units !== 'imperial') {
    throw new SettingsError('units must be "metric" or "imperial"');
  }
  return sanitizeSettings(input);
}
