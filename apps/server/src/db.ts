import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

export type Database = DatabaseSync;

/**
 * Schema changes, in order. Each runs once, in a transaction, and the database's `user_version`
 * records how many have run. Never edit one that has been released; add a new one.
 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;

  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
    settings TEXT,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX sessions_by_user ON sessions (user_id);

  CREATE TABLE invites (
    token_hash TEXT PRIMARY KEY,
    created_by TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_by TEXT REFERENCES users (id) ON DELETE SET NULL,
    used_at INTEGER
  ) STRICT;

  CREATE TABLE workouts (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    visibility TEXT NOT NULL CHECK (visibility IN ('private', 'unlisted', 'public')),
    search TEXT NOT NULL,
    duration_s REAL NOT NULL,
    load REAL NOT NULL,
    focus TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX workouts_by_owner ON workouts (owner_id);
  CREATE INDEX workouts_by_visibility ON workouts (visibility, created_at);

  CREATE TABLE workout_saves (
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    workout_id TEXT NOT NULL REFERENCES workouts (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, workout_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX workout_saves_by_workout ON workout_saves (workout_id);

  CREATE TABLE rides (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    summary TEXT NOT NULL,
    data BLOB NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX rides_by_user ON rides (user_id, started_at);
  `,
];

/** Bring the schema up to date. Refuses a database written by a newer version of the server. */
export function migrate(db: Database): void {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as {
    user_version: number;
  };
  if (version > MIGRATIONS.length) {
    throw new Error(
      `The database is at schema version ${version}, but this server only knows ${MIGRATIONS.length}. Use a newer server or restore a backup.`,
    );
  }
  for (let i = version; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i]!);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

/**
 * Open (or create) the database. Write-ahead logging lets readers carry on while a write is in
 * progress; foreign keys are on, so deleting a user deletes what they own.
 */
export function openDatabase(path: string): Database {
  const db = new DatabaseSync(path, { timeout: 5000, enableForeignKeyConstraints: true });
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  migrate(db);
  return db;
}

export function openDataDir(dataDir: string): Database {
  mkdirSync(dataDir, { recursive: true });
  return openDatabase(join(dataDir, 'openhomecycling.db'));
}

/** Copy the live database to `path`, page by page, while the server keeps running. */
export async function backupDatabase(db: Database, path: string): Promise<void> {
  await backup(db, path);
}

/** Run `work` in a transaction; it commits if `work` returns and rolls back if it throws. */
export function transaction<T>(db: Database, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
