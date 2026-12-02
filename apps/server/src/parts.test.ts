import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, test } from 'vitest';
import { loadConfig } from './config.ts';
import { backupDatabase, MIGRATIONS, migrate, openDatabase, openDataDir } from './db.ts';
import { hashPassword, needsRehash, verifyPassword } from './password.ts';
import { RateLimiter } from './rate-limit.ts';

describe('passwords', () => {
  test('are hashed with Argon2id in the PHC format and verified', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(hash).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
    );
    expect(await verifyPassword('correct horse battery staple', hash)).toBe(true);
    expect(await verifyPassword('correct horse battery stapler', hash)).toBe(false);
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  test('a malformed hash never matches', async () => {
    expect(await verifyPassword('', '')).toBe(false);
    expect(await verifyPassword('x', '$argon2i$v=19$m=8,t=1,p=1$c2FsdHNhbHQ$aGFzaGhhc2g')).toBe(
      false,
    );
  });

  test('weaker stored parameters ask for a rehash', async () => {
    expect(needsRehash(await hashPassword('x'))).toBe(false);
    expect(
      needsRehash(
        '$argon2id$v=19$m=8192,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2g',
      ),
    ).toBe(true);
  });
});

describe('rate limiter', () => {
  test('allows the limit per window and says how long to wait', () => {
    let now = 0;
    const limiter = new RateLimiter({ limit: 2, windowMs: 60_000, now: () => now });
    expect(limiter.attempt('a')).toBe(0);
    expect(limiter.attempt('a')).toBe(0);
    expect(limiter.attempt('a')).toBe(60);
    expect(limiter.attempt('b')).toBe(0);
    now = 30_000;
    expect(limiter.attempt('a')).toBe(30);
    now = 60_000;
    expect(limiter.attempt('a')).toBe(0);
  });

  test('a blocked key blocks the whole attempt', () => {
    const limiter = new RateLimiter({ limit: 1, windowMs: 1000, now: () => 0 });
    limiter.attempt('user');
    expect(limiter.attempt('address', 'user')).toBe(1);
    // The refused attempt was not counted against the address.
    expect(limiter.attempt('address')).toBe(0);
  });
});

describe('database', () => {
  test('migrations run once and record the version', () => {
    const db = openDatabase(':memory:');
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
    migrate(db);
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
  });

  test('a database from a newer server is refused', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
    expect(() => migrate(db)).toThrow(/newer server/);
  });

  test('uses write-ahead logging on disk and can be backed up while open', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ohc-db-'));
    const db = openDataDir(dir);
    expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
    db.prepare(`INSERT INTO settings (key, value) VALUES ('signup', 'open')`).run();
    await backupDatabase(db, join(dir, 'backup.db'));
    const copy = new DatabaseSync(join(dir, 'backup.db'));
    expect(copy.prepare('SELECT value FROM settings').get()).toEqual({ value: 'open' });
  });
});

describe('config', () => {
  test('defaults and checks', () => {
    const config = loadConfig({});
    expect(config.port).toBe(3000);
    expect(config.trustProxy).toBe(false);
    expect(config.publicOrigin).toBeNull();
    expect(
      loadConfig({ OHC_PUBLIC_URL: 'https://bike.example.ts.net/some/path' }).publicOrigin,
    ).toBe('https://bike.example.ts.net');
    expect(loadConfig({ OHC_WEB_DIR: '' }).webDir).toBeNull();
    expect(() => loadConfig({ PORT: 'eighty' })).toThrow(/PORT/);
    expect(() => loadConfig({ OHC_TRUST_PROXY: 'maybe' })).toThrow(/OHC_TRUST_PROXY/);
    expect(() => loadConfig({ OHC_PUBLIC_URL: 'not a url' })).toThrow(/OHC_PUBLIC_URL/);
  });
});
