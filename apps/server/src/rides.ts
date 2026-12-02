import { gunzipSync, gzipSync } from 'node:zlib';
import type { RideListItem, RideSummaryFields } from './api.ts';
import type { Database } from './db.ts';

/**
 * Finished rides as the web app records them: summary, recording and, for rides on a map, the
 * track. The server keeps them for their owner only, compressed, and hands them back unchanged;
 * the browser turns them into FIT and GPX files.
 */

/** Twelve hours of one-second samples. */
export const MAX_SAMPLES = 12 * 3600;
const MAX_EVENTS = 20_000;
const MAX_TRACK_POINTS = 200_000;
const MAX_TEXT = 300;

export class RideError extends Error {
  override name = 'RideError';
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function finite(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RideError(`${what} must be a number`);
  }
  return value;
}

function finiteOrNull(value: unknown, what: string): number | null {
  return value === null ? null : finite(value, what);
}

function array(value: unknown, what: string, max: number): unknown[] {
  if (!Array.isArray(value)) throw new RideError(`${what} must be a list`);
  if (value.length > max) throw new RideError(`${what} has more than ${max} entries`);
  return value;
}

function text(value: unknown, what: string, nullable = false): string | null {
  if (nullable && value === null) return null;
  if (typeof value !== 'string' || value.length > MAX_TEXT) {
    throw new RideError(`${what} must be text of at most ${MAX_TEXT} characters`);
  }
  return value;
}

const SUMMARY_KEYS = [
  'elapsedS',
  'movingS',
  'distanceM',
  'ascentM',
  'avgSpeedMps',
  'avgPowerW',
  'maxPowerW',
  'workKJ',
] as const;
const SAMPLE_KEYS = [
  'elapsedS',
  'distanceM',
  'positionM',
  'speedMps',
  'elevationM',
  'grade',
  'powerW',
] as const;
const EVENT_TYPES = new Set(['start', 'pause', 'resume', 'lap', 'finish']);

/**
 * Check a ride from the network and copy only the known fields, so nothing else is stored.
 * Returns the copy and what the ride list needs.
 */
export function validateRide(
  value: unknown,
  id: string,
): { ride: Json; item: RideListItem; startedAtMs: number } {
  if (!isObject(value)) throw new RideError('A ride must be an object');

  const startedAt = text(value.startedAt, 'startedAt')!;
  const startedAtMs = Date.parse(startedAt);
  if (!Number.isFinite(startedAtMs)) throw new RideError('startedAt must be a date');

  if (!isObject(value.summary)) throw new RideError('summary must be an object');
  const summaryInput = value.summary;
  const summary = Object.fromEntries(
    SUMMARY_KEYS.map((key) => [key, finite(summaryInput[key], `summary.${key}`)]),
  ) as unknown as RideSummaryFields;

  if (!isObject(value.recording)) throw new RideError('recording must be an object');
  const samples = array(value.recording.samples, 'recording.samples', MAX_SAMPLES).map((s, i) => {
    if (!isObject(s)) throw new RideError(`sample ${i} must be an object`);
    const sample: Json = {};
    for (const key of SAMPLE_KEYS) sample[key] = finite(s[key], `sample ${i} ${key}`);
    sample.cadenceRpm = finiteOrNull(s.cadenceRpm, `sample ${i} cadenceRpm`);
    sample.heartRateBpm = finiteOrNull(s.heartRateBpm, `sample ${i} heartRateBpm`);
    return sample;
  });
  const events = array(value.recording.events, 'recording.events', MAX_EVENTS).map((e, i) => {
    if (!isObject(e) || typeof e.type !== 'string' || !EVENT_TYPES.has(e.type)) {
      throw new RideError(`event ${i} has an unknown type`);
    }
    const event: Json = { type: e.type, elapsedS: finite(e.elapsedS, `event ${i} elapsedS`) };
    if (e.reason === 'user' || e.reason === 'auto') event.reason = e.reason;
    return event;
  });

  let track: Json | null = null;
  if (value.track !== null) {
    if (!isObject(value.track)) throw new RideError('track must be an object or null');
    const points = array(value.track.points, 'track.points', MAX_TRACK_POINTS).map((p, i) => {
      if (!isObject(p)) throw new RideError(`track point ${i} must be an object`);
      return {
        lat: finite(p.lat, `track point ${i} lat`),
        lon: finite(p.lon, `track point ${i} lon`),
        e: finite(p.e, `track point ${i} e`),
        n: finite(p.n, `track point ${i} n`),
        distanceM: finite(p.distanceM, `track point ${i} distanceM`),
      };
    });
    track = { points, lengthM: finite(value.track.lengthM, 'track.lengthM') };
  }

  const routeName = text(value.routeName, 'routeName')!;
  const ride: Json = {
    routeId: text(value.routeId, 'routeId', true),
    routeName,
    track,
    startedAt: new Date(startedAtMs).toISOString(),
    recording: { samples, events },
    summary,
  };
  const item: RideListItem = {
    id,
    routeName,
    startedAt: ride.startedAt as string,
    summary,
    hasTrack: track !== null,
  };
  if (value.test === 'ramp') ride.test = item.test = 'ramp';
  return { ride, item, startedAtMs };
}

export class RideConflict extends Error {
  override name = 'RideConflict';
}

/**
 * Store a ride. Uploading the same ride again is harmless: rides do not change after they are
 * finished, so a second upload with the same id is ignored. An id that belongs to someone else
 * is refused.
 */
export function putRide(
  db: Database,
  userId: string,
  id: string,
  body: unknown,
  now: number,
): 'created' | 'exists' {
  const existing = db.prepare('SELECT user_id FROM rides WHERE id = ?').get(id) as
    { user_id: string } | undefined;
  if (existing) {
    if (existing.user_id !== userId)
      throw new RideConflict('A ride with this id belongs to someone else.');
    return 'exists';
  }
  const { ride, item, startedAtMs } = validateRide(body, id);
  db.prepare(
    `INSERT INTO rides (id, user_id, name, started_at, summary, data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    item.routeName,
    startedAtMs,
    JSON.stringify(item),
    gzipSync(JSON.stringify(ride)),
    now,
  );
  return 'created';
}

export function listRides(db: Database, userId: string): RideListItem[] {
  const rows = db
    .prepare('SELECT summary FROM rides WHERE user_id = ? ORDER BY started_at DESC')
    .all(userId) as { summary: string }[];
  return rows.map((row) => JSON.parse(row.summary) as RideListItem);
}

/** The ride as JSON text, ready to send, or null. */
export function getRideJson(db: Database, userId: string, id: string): string | null {
  const row = db.prepare('SELECT data FROM rides WHERE id = ? AND user_id = ?').get(id, userId) as
    { data: Uint8Array } | undefined;
  return row ? gunzipSync(row.data).toString('utf8') : null;
}

export function deleteRide(db: Database, userId: string, id: string): boolean {
  return db.prepare('DELETE FROM rides WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}
