import {
  type Workout,
  WORKOUT_FOCUSES,
  type WorkoutFocus,
  workoutFocus,
  workoutStats,
} from '@ohc/core';
import {
  LIBRARY_SORTS,
  type LibrarySort,
  VISIBILITIES,
  type Visibility,
  type WorkoutEntry,
} from './api.ts';
import type { Database } from './db.ts';

export { LIBRARY_SORTS, type LibrarySort, VISIBILITIES, type Visibility, type WorkoutEntry };

export class WorkoutConflict extends Error {
  override name = 'WorkoutConflict';
}

/** Lower-case text the library search runs over. */
function searchText(workout: Workout): string {
  return [workout.name, workout.description, workout.author, ...workout.tags]
    .join(' ')
    .toLowerCase();
}

/**
 * Create or update one of the user's workouts. Duration, load and focus are computed here,
 * with the owner's FTP for workouts written in watts. A workout id that belongs to someone else
 * is refused.
 */
export function putWorkout(
  db: Database,
  input: { ownerId: string; workout: Workout; visibility: Visibility; ftpW: number },
  now: number,
): 'created' | 'updated' {
  const { ownerId, workout, visibility, ftpW } = input;
  const existing = db.prepare('SELECT owner_id FROM workouts WHERE id = ?').get(workout.id) as
    { owner_id: string } | undefined;
  if (existing && existing.owner_id !== ownerId) {
    throw new WorkoutConflict('A workout with this id belongs to someone else.');
  }
  const stats = workoutStats(workout, ftpW);
  const values = {
    id: workout.id,
    owner: ownerId,
    visibility,
    search: searchText(workout),
    duration: stats.durationS,
    load: stats.load,
    focus: workoutFocus(workout, ftpW),
    data: JSON.stringify(workout),
    now,
  };
  if (existing) {
    db.prepare(
      `UPDATE workouts SET visibility = :visibility, search = :search, duration_s = :duration,
         load = :load, focus = :focus, data = :data, updated_at = :now
       WHERE id = :id AND owner_id = :owner`,
    ).run(values);
    return 'updated';
  }
  db.prepare(
    `INSERT INTO workouts
       (id, owner_id, visibility, search, duration_s, load, focus, data, created_at, updated_at)
     VALUES (:id, :owner, :visibility, :search, :duration, :load, :focus, :data, :now, :now)`,
  ).run(values);
  return 'created';
}

export function deleteWorkout(db: Database, ownerId: string, id: string): boolean {
  return (
    db.prepare('DELETE FROM workouts WHERE id = ? AND owner_id = ?').run(id, ownerId).changes > 0
  );
}

const ENTRY_COLUMNS = `
  w.id, w.data, w.visibility, w.duration_s, w.load, w.focus, w.created_at,
  u.username AS owner,
  w.owner_id = :me AS mine,
  (SELECT COUNT(*) FROM workout_saves s WHERE s.workout_id = w.id) AS saves,
  EXISTS (SELECT 1 FROM workout_saves s WHERE s.workout_id = w.id AND s.user_id = :me) AS saved`;

/** What a signed-in user may open: their own workouts and anything not private. */
const VISIBLE = `(w.owner_id = :me OR w.visibility != 'private')`;

interface EntryRow {
  data: string;
  visibility: Visibility;
  duration_s: number;
  load: number;
  focus: WorkoutFocus;
  owner: string;
  mine: number;
  saves: number;
  saved: number;
}

const toEntry = (row: EntryRow): WorkoutEntry => ({
  workout: JSON.parse(row.data) as Workout,
  visibility: row.visibility,
  owner: row.owner,
  mine: row.mine === 1,
  durationS: row.duration_s,
  load: row.load,
  focus: row.focus,
  saves: row.saves,
  saved: row.saved === 1,
});

export function listOwnWorkouts(db: Database, userId: string): WorkoutEntry[] {
  const rows = db
    .prepare(
      `SELECT ${ENTRY_COLUMNS} FROM workouts w JOIN users u ON u.id = w.owner_id
       WHERE w.owner_id = :me ORDER BY w.created_at`,
    )
    .all({ me: userId }) as unknown as EntryRow[];
  return rows.map(toEntry);
}

export function getVisibleWorkout(db: Database, userId: string, id: string): WorkoutEntry | null {
  const row = db
    .prepare(
      `SELECT ${ENTRY_COLUMNS} FROM workouts w JOIN users u ON u.id = w.owner_id
       WHERE w.id = :id AND ${VISIBLE}`,
    )
    .get({ me: userId, id }) as EntryRow | undefined;
  return row ? toEntry(row) : null;
}

/** Workouts the user saved with ❤ that they can still open, most recently saved first. */
export function listSavedWorkouts(db: Database, userId: string): WorkoutEntry[] {
  const rows = db
    .prepare(
      `SELECT ${ENTRY_COLUMNS} FROM workout_saves mine
       JOIN workouts w ON w.id = mine.workout_id
       JOIN users u ON u.id = w.owner_id
       WHERE mine.user_id = :me AND ${VISIBLE}
       ORDER BY mine.created_at DESC`,
    )
    .all({ me: userId }) as unknown as EntryRow[];
  return rows.map(toEntry);
}

/**
 * Save a workout with ❤. Only workouts the user can open and does not own can be saved.
 * Returns false if there is no such workout.
 */
export function saveWorkout(db: Database, userId: string, id: string, now: number): boolean {
  const entry = getVisibleWorkout(db, userId, id);
  if (!entry || entry.mine) return false;
  db.prepare(
    `INSERT INTO workout_saves (user_id, workout_id, created_at) VALUES (?, ?, ?)
     ON CONFLICT DO NOTHING`,
  ).run(userId, id, now);
  return true;
}

export function unsaveWorkout(db: Database, userId: string, id: string): void {
  db.prepare('DELETE FROM workout_saves WHERE user_id = ? AND workout_id = ?').run(userId, id);
}

export interface LibraryQuery {
  /** Words that must all appear in the name, description, tags or owner. */
  text: string;
  focus: WorkoutFocus | null;
  minDurationS: number | null;
  maxDurationS: number | null;
  sort: LibrarySort;
  limit: number;
  offset: number;
}

export const LIBRARY_PAGE_MAX = 50;
const MAX_SEARCH_WORDS = 8;

export function isFocus(value: string): value is WorkoutFocus {
  return (WORKOUT_FOCUSES as readonly string[]).includes(value);
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Public workouts matching the query, and how many match in total. */
export function searchLibrary(
  db: Database,
  userId: string,
  query: LibraryQuery,
): { total: number; entries: WorkoutEntry[] } {
  const where = [`w.visibility = 'public'`];
  // node:sqlite refuses named parameters a statement does not use, so `me` is added later.
  const params: Record<string, string | number> = {};
  const words = query.text.toLowerCase().split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_WORDS);
  words.forEach((word, i) => {
    where.push(`(w.search || ' ' || lower(u.username)) LIKE :w${i} ESCAPE '\\'`);
    params[`w${i}`] = `%${escapeLike(word)}%`;
  });
  if (query.focus !== null) {
    where.push('w.focus = :focus');
    params.focus = query.focus;
  }
  if (query.minDurationS !== null) {
    where.push('w.duration_s >= :min');
    params.min = query.minDurationS;
  }
  if (query.maxDurationS !== null) {
    where.push('w.duration_s <= :max');
    params.max = query.maxDurationS;
  }
  const from = `FROM workouts w JOIN users u ON u.id = w.owner_id WHERE ${where.join(' AND ')}`;
  const { total } = db.prepare(`SELECT COUNT(*) AS total ${from}`).get(params) as {
    total: number;
  };
  const order =
    query.sort === 'saves'
      ? 'saves DESC, w.created_at DESC, w.rowid DESC'
      : 'w.created_at DESC, w.rowid DESC';
  const rows = db
    .prepare(`SELECT ${ENTRY_COLUMNS} ${from} ORDER BY ${order} LIMIT :limit OFFSET :offset`)
    .all({
      ...params,
      me: userId,
      limit: query.limit,
      offset: query.offset,
    }) as unknown as EntryRow[];
  return { total, entries: rows.map(toEntry) };
}
