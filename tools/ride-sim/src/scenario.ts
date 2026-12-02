import { type Course, createCourse, DEFAULT_BIKE, type RiderProfile } from '@ohc/core';
import type { PowerSegment } from '@ohc/trainer';

/** A scripted ride: who rides, on what profile, with what power over time. */
export interface Scenario {
  name: string;
  rider: RiderProfile;
  course: Course;
  power: PowerSegment[];
}

/**
 * Validate a scenario read from JSON. The file format is:
 *
 *   {
 *     "name": "Hill repeat",
 *     "rider": { "riderMassKg": 75 },
 *     "course": [[0, 400], [1000, 400], [2000, 460]],
 *     "power": [{ "durationS": 300, "powerW": 200 }]
 *   }
 *
 * `course` is a list of [distance in metres, elevation in metres]. `rider` accepts any field of
 * RiderProfile; all but `riderMassKg` have defaults.
 */
export function parseScenario(json: unknown): Scenario {
  if (!isRecord(json)) throw new Error('Scenario must be a JSON object');

  if (!isRecord(json.rider) || typeof json.rider.riderMassKg !== 'number') {
    throw new Error('"rider.riderMassKg" is required and must be a number');
  }
  const rider: RiderProfile = { ...DEFAULT_BIKE, riderMassKg: json.rider.riderMassKg };
  for (const key of ['bikeMassKg', 'cdA', 'crr', 'drivetrainEfficiency'] as const) {
    const value = json.rider[key];
    if (value === undefined) continue;
    if (typeof value !== 'number') throw new Error(`"rider.${key}" must be a number`);
    rider[key] = value;
  }

  if (!Array.isArray(json.course))
    throw new Error('"course" must be a list of [distance, elevation]');
  const points = json.course.map((entry: unknown, index) => {
    if (!Array.isArray(entry) || typeof entry[0] !== 'number' || typeof entry[1] !== 'number') {
      throw new Error(`"course[${index}]" must be [distance, elevation] as numbers`);
    }
    return { distanceM: entry[0], elevationM: entry[1] };
  });

  if (!Array.isArray(json.power) || json.power.length === 0) {
    throw new Error('"power" must be a non-empty list of { durationS, powerW }');
  }
  const power = json.power.map((entry: unknown, index): PowerSegment => {
    if (
      !isRecord(entry) ||
      typeof entry.durationS !== 'number' ||
      typeof entry.powerW !== 'number'
    ) {
      throw new Error(`"power[${index}]" must have numeric durationS and powerW`);
    }
    const segment: PowerSegment = { durationS: entry.durationS, powerW: entry.powerW };
    if (typeof entry.cadenceRpm === 'number') segment.cadenceRpm = entry.cadenceRpm;
    return segment;
  });

  const name = typeof json.name === 'string' ? json.name : 'Untitled scenario';
  return { name, rider, course: createCourse(points, name), power };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
