import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DEFAULT_SETTINGS, type RiderSettings, sanitizeSettings } from '@ohc/core';
import type { Role, SignupMode, User } from './api.ts';
import { type Database, transaction } from './db.ts';

export type { Role, SignupMode, User };

export const SESSION_LIFETIME_MS = 30 * 24 * 3600 * 1000;
/** A session is extended at most once a day, to keep writes rare. */
export const SESSION_EXTEND_AFTER_MS = 24 * 3600 * 1000;
export const INVITE_LIFETIME_MS = 7 * 24 * 3600 * 1000;

/** 3 to 32 letters, digits, dots, dashes and underscores, starting and ending with a letter or digit. */
export const USERNAME_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{1,30})[A-Za-z0-9]$/;

export class AccountError extends Error {
  override name = 'AccountError';
}

/** A random token for a cookie or link, and the hash under which the database keeps it. */
function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

interface UserRow {
  id: string;
  username: string;
  role: Role;
  created_at: number;
}

const toUser = (row: UserRow): User => ({
  id: row.id,
  username: row.username,
  role: row.role,
  createdAt: row.created_at,
});

export function getSignupMode(db: Database): SignupMode {
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'signup'`).get() as
    { value: string } | undefined;
  return row?.value === 'open' ? 'open' : 'invite';
}

export function setSignupMode(db: Database, mode: SignupMode): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('signup', ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  ).run(mode);
}

export function countUsers(db: Database): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
}

function inviteIsValid(db: Database, token: string, now: number): boolean {
  return (
    db
      .prepare('SELECT 1 FROM invites WHERE token_hash = ? AND used_by IS NULL AND expires_at > ?')
      .get(hashToken(token), now) !== undefined
  );
}

/**
 * Check, before the (slow) password hash, whether an account could be created. Throws an
 * AccountError saying why not.
 */
export function checkSignup(db: Database, invite: string | null, now: number): void {
  if (countUsers(db) === 0 || getSignupMode(db) === 'open') return;
  if (invite === null) throw new AccountError('You need an invite link to create an account here.');
  if (!inviteIsValid(db, invite, now)) {
    throw new AccountError('This invite link has been used or has expired. Ask for a new one.');
  }
}

/**
 * Create an account. The first one on an instance becomes the admin. After that, sign-up is
 * open or needs an unused invite, which this uses up. All of it happens in one transaction, so
 * two people cannot both become the first user or share one invite.
 */
export function createUser(
  db: Database,
  input: { username: string; passwordHash: string; invite: string | null },
  now: number,
): User {
  return transaction(db, () => {
    const first = countUsers(db) === 0;
    checkSignup(db, input.invite, now);
    const taken = db.prepare('SELECT 1 FROM users WHERE username = ?').get(input.username);
    if (taken) throw new AccountError('That username is taken.');
    const user: User = {
      id: randomUUID(),
      username: input.username,
      role: first ? 'admin' : 'member',
      createdAt: now,
    };
    db.prepare(
      'INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(user.id, user.username, input.passwordHash, user.role, now);
    if (!first && getSignupMode(db) === 'invite' && input.invite !== null) {
      db.prepare('UPDATE invites SET used_by = ?, used_at = ? WHERE token_hash = ?').run(
        user.id,
        now,
        hashToken(input.invite),
      );
    }
    return user;
  });
}

export function findUserForSignIn(
  db: Database,
  username: string,
): { user: User; passwordHash: string } | null {
  const row = db
    .prepare('SELECT id, username, role, created_at, password_hash FROM users WHERE username = ?')
    .get(username) as (UserRow & { password_hash: string }) | undefined;
  return row ? { user: toUser(row), passwordHash: row.password_hash } : null;
}

export function passwordHashOf(db: Database, userId: string): string | null {
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as
    { password_hash: string } | undefined;
  return row?.password_hash ?? null;
}

/** Store a new password hash and end every session of the user except `keepToken`. */
export function setPasswordHash(
  db: Database,
  userId: string,
  passwordHash: string,
  keepToken: string | null = null,
): void {
  transaction(db, () => {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
      userId,
      keepToken === null ? '' : hashToken(keepToken),
    );
  });
}

export function listUsers(db: Database): User[] {
  return (
    db
      .prepare('SELECT id, username, role, created_at FROM users ORDER BY created_at')
      .all() as unknown as UserRow[]
  ).map(toUser);
}

export function findUser(db: Database, username: string): User | null {
  const row = db
    .prepare('SELECT id, username, role, created_at FROM users WHERE username = ?')
    .get(username) as UserRow | undefined;
  return row ? toUser(row) : null;
}

/** Delete a user and everything they own. The last admin cannot be deleted. */
export function deleteUser(db: Database, userId: string): boolean {
  return transaction(db, () => {
    const row = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as
      { role: Role } | undefined;
    if (!row) return false;
    if (row.role === 'admin') {
      const admins = db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin'`).get() as {
        n: number;
      };
      if (admins.n <= 1) throw new AccountError('The last admin cannot be deleted.');
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    return true;
  });
}

export function getSettings(db: Database, userId: string): RiderSettings {
  const row = db.prepare('SELECT settings FROM users WHERE id = ?').get(userId) as
    { settings: string | null } | undefined;
  if (!row?.settings) return DEFAULT_SETTINGS;
  return sanitizeSettings(JSON.parse(row.settings));
}

/** Whether the user has ever stored settings, so a first sign-in can offer the browser's. */
export function hasSettings(db: Database, userId: string): boolean {
  const row = db.prepare('SELECT settings FROM users WHERE id = ?').get(userId) as
    { settings: string | null } | undefined;
  return Boolean(row?.settings);
}

export function setSettings(db: Database, userId: string, settings: RiderSettings): void {
  db.prepare('UPDATE users SET settings = ? WHERE id = ?').run(JSON.stringify(settings), userId);
}

// Sessions -------------------------------------------------------------------------------------

export function createSession(db: Database, userId: string, now: number): string {
  const { token, hash } = newToken();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
  ).run(hash, userId, now, now + SESSION_LIFETIME_MS);
  return token;
}

export interface Session {
  user: User;
  expiresAt: number;
}

export function findSession(db: Database, token: string, now: number): Session | null {
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.role, u.created_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(hashToken(token), now) as (UserRow & { expires_at: number }) | undefined;
  return row ? { user: toUser(row), expiresAt: row.expires_at } : null;
}

/** Push the expiry back if a day has passed since it was last set. True if it was extended. */
export function extendSession(db: Database, token: string, session: Session, now: number): boolean {
  if (session.expiresAt - now > SESSION_LIFETIME_MS - SESSION_EXTEND_AFTER_MS) return false;
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(
    now + SESSION_LIFETIME_MS,
    hashToken(token),
  );
  return true;
}

export function deleteSession(db: Database, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function deleteExpired(db: Database, now: number): void {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  db.prepare('DELETE FROM invites WHERE used_by IS NULL AND expires_at <= ?').run(now);
}

// Invites --------------------------------------------------------------------------------------

export function createInvite(db: Database, createdBy: string, now: number): string {
  const { token, hash } = newToken();
  db.prepare(
    'INSERT INTO invites (token_hash, created_by, created_at, expires_at) VALUES (?, ?, ?, ?)',
  ).run(hash, createdBy, now, now + INVITE_LIFETIME_MS);
  return token;
}
