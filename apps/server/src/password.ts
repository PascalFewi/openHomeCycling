import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Argon2id at the OWASP minimum: 19 MiB, 2 passes, 1 lane. Hashes are stored in the PHC string
 * format, which carries the parameters, so they can be raised later without breaking existing
 * passwords: `needsRehash` tells when a stored hash is below the current settings.
 */
export const ARGON2_PARAMETERS = { memory: 19_456, passes: 2, parallelism: 1 } as const;

const TAG_LENGTH = 32;
const SALT_LENGTH = 16;

export const PASSWORD_LIMITS = { min: 8, max: 256 } as const;

interface Parameters {
  memory: number;
  passes: number;
  parallelism: number;
}

function derive(password: string, salt: Buffer, parameters: Parameters, tagLength: number) {
  return new Promise<Buffer>((resolve, reject) => {
    argon2(
      'argon2id',
      { message: password, nonce: salt, tagLength, ...parameters },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

const b64 = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, ARGON2_PARAMETERS, TAG_LENGTH);
  const { memory, passes, parallelism } = ARGON2_PARAMETERS;
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${b64(salt)}$${b64(key)}`;
}

const PHC =
  /^\$argon2id\$v=19\$m=(\d{1,10}),t=(\d{1,10}),p=(\d{1,3})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

function parse(hash: string) {
  const match = PHC.exec(hash);
  if (!match) return null;
  const [, m, t, p, salt, key] = match;
  return {
    parameters: { memory: Number(m), passes: Number(t), parallelism: Number(p) },
    salt: Buffer.from(salt!, 'base64'),
    key: Buffer.from(key!, 'base64'),
  };
}

/** True if `password` matches `hash`. A malformed hash never matches. */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const parsed = parse(hash);
  if (!parsed || parsed.key.length < 16) return false;
  const key = await derive(password, parsed.salt, parsed.parameters, parsed.key.length);
  return timingSafeEqual(key, parsed.key);
}

export function needsRehash(hash: string): boolean {
  const parsed = parse(hash);
  if (!parsed) return true;
  const { memory, passes, parallelism } = parsed.parameters;
  return (
    memory < ARGON2_PARAMETERS.memory ||
    passes < ARGON2_PARAMETERS.passes ||
    parallelism < ARGON2_PARAMETERS.parallelism
  );
}

/**
 * Hashed in place of a real one when the username does not exist, so a failed sign-in takes
 * the same time whether or not the account exists.
 */
let dummyHash: Promise<string> | null = null;
export function dummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
  return dummyHash;
}

/** A readable random password, for the command-line reset. */
export function randomPassword(): string {
  return randomBytes(15).toString('base64url');
}
