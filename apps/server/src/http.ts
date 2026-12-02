import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context, MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Config } from './config.ts';

/** An error the client should see, with its status and a message written for the rider. */
export class ApiError extends Error {
  override name = 'ApiError';
  readonly status: ContentfulStatusCode;
  readonly headers: Record<string, string>;

  constructor(status: ContentfulStatusCode, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

/** Parse a JSON request body. Anything else is a 400 or 415, never a 500. */
export async function readJson(c: Context): Promise<unknown> {
  const type = c.req.header('content-type') ?? '';
  if (!/^application\/json\s*(;|$)/i.test(type)) {
    throw new ApiError(415, 'Send the request body as application/json.');
  }
  try {
    return await c.req.json();
  } catch {
    throw new ApiError(400, 'The request body is not valid JSON.');
  }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The body as an object, or a 400. */
export async function readObject(c: Context): Promise<Record<string, unknown>> {
  const body = await readJson(c);
  if (!isObject(body)) throw new ApiError(400, 'The request body must be a JSON object.');
  return body;
}

export function requireString(
  body: Record<string, unknown>,
  key: string,
  { max = 1000 }: { max?: number } = {},
): string {
  const value = body[key];
  if (typeof value !== 'string' || value.length > max) {
    throw new ApiError(400, `${key} must be a string of at most ${max} characters.`);
  }
  return value;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Refuse state-changing requests that a browser sent on behalf of another site. Browsers
 * mark every request with `Sec-Fetch-Site`; older ones at least send `Origin` on cross-origin
 * requests. A request with neither came from outside a browser (curl, a script), so no third
 * party is riding on the rider's cookies. On top of this, every endpoint that takes a body
 * accepts only JSON, which a plain HTML form cannot send. Same approach as Go's
 * `http.CrossOriginProtection`.
 */
export function sameOriginOnly(config: Pick<Config, 'publicOrigin'>): MiddlewareHandler {
  return async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next();
    const site = c.req.header('sec-fetch-site');
    const origin = c.req.header('origin');
    if (site !== undefined) {
      if (site !== 'same-origin') throw new ApiError(403, 'Cross-site requests are not allowed.');
    } else if (origin !== undefined) {
      const allowed = [new URL(c.req.url).origin, config.publicOrigin];
      if (!allowed.includes(origin)) {
        throw new ApiError(403, 'Cross-site requests are not allowed.');
      }
    }
    return next();
  };
}

/** The client's address, for rate limiting. Behind a trusted proxy, the address it reports. */
export function clientAddress(c: Context, config: Pick<Config, 'trustProxy'>): string {
  if (config.trustProxy) {
    const forwarded = c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim();
    if (forwarded) return forwarded;
  }
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    // Not running under the Node server, for example in tests.
    return 'unknown';
  }
}

/** Whether the rider reached the server over HTTPS, so cookies can be marked `Secure`. */
export function isHttps(c: Context, config: Pick<Config, 'trustProxy' | 'publicOrigin'>): boolean {
  if (new URL(c.req.url).protocol === 'https:') return true;
  if (config.trustProxy && c.req.header('x-forwarded-proto') === 'https') return true;
  return config.publicOrigin?.startsWith('https:') ?? false;
}
