import { serveStatic } from '@hono/node-server/serve-static';
import { SettingsError, validateSettings, validateWorkout, WorkoutError } from '@ohc/core';
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import {
  AccountError,
  checkSignup,
  countUsers,
  createInvite,
  createSession,
  createUser,
  deleteExpired,
  deleteSession,
  deleteUser,
  extendSession,
  findSession,
  findUser,
  findUserForSignIn,
  getSettings,
  getSignupMode,
  hasSettings,
  INVITE_LIFETIME_MS,
  listUsers,
  passwordHashOf,
  SESSION_LIFETIME_MS,
  setPasswordHash,
  setSettings,
  setSignupMode,
  type User,
  USERNAME_PATTERN,
} from './accounts.ts';
import type { Config } from './config.ts';
import type { Database } from './db.ts';
import {
  ApiError,
  clientAddress,
  isHttps,
  readJson,
  readObject,
  requireString,
  sameOriginOnly,
} from './http.ts';
import {
  dummyPasswordHash,
  hashPassword,
  needsRehash,
  PASSWORD_LIMITS,
  verifyPassword,
} from './password.ts';
import { RateLimiter } from './rate-limit.ts';
import { deleteRide, getRideJson, listRides, putRide, RideConflict, RideError } from './rides.ts';
import {
  deleteWorkout,
  getVisibleWorkout,
  isFocus,
  LIBRARY_PAGE_MAX,
  LIBRARY_SORTS,
  type LibrarySort,
  listOwnWorkouts,
  listSavedWorkouts,
  putWorkout,
  saveWorkout,
  searchLibrary,
  unsaveWorkout,
  VISIBILITIES,
  type Visibility,
  WorkoutConflict,
} from './workouts.ts';

export const SESSION_COOKIE = 'ohc_session';

/** Largest request body: a twelve-hour ride with its track. Everything else is far smaller. */
const MAX_BODY_BYTES = 24 * 1024 * 1024;
const MAX_SMALL_BODY_BYTES = 256 * 1024;

/** Ids are made by the browser (a random UUID with a prefix); keep them short and plain. */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * What the page may load. The map tiles, heights and the bridge and tunnel lookup come from
 * swisstopo and OpenStreetMap's Overpass API; MapLibre runs its worker from a blob URL, and
 * React sets inline styles.
 */
const CONTENT_SECURITY_POLICY = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'"],
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", 'data:', 'blob:', 'https://*.geo.admin.ch', 'https://tiles.mapterhorn.com'],
  connectSrc: [
    "'self'",
    'https://*.geo.admin.ch',
    'https://tiles.mapterhorn.com',
    'https://overpass-api.de',
  ],
  workerSrc: ["'self'", 'blob:'],
  fontSrc: ["'self'", 'data:'],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'self'"],
};

export interface AppOptions {
  db: Database;
  config: Pick<Config, 'trustProxy' | 'publicOrigin' | 'webDir'> &
    Partial<Pick<Config, 'roadsDir'>>;
  version?: string;
  now?: () => number;
}

interface SessionVariables {
  session: { user: User; token: string } | null;
}

type AppContext = Context<{ Variables: SessionVariables }>;

function requireUser(c: AppContext): User {
  const session = c.get('session');
  if (!session) throw new ApiError(401, 'Sign in first.');
  return session.user;
}

function requireAdmin(c: AppContext): User {
  const user = requireUser(c);
  if (user.role !== 'admin') throw new ApiError(403, 'Only an admin can do this.');
  return user;
}

function requireId(c: AppContext): string {
  const id = c.req.param('id') ?? '';
  if (!ID_PATTERN.test(id)) throw new ApiError(404, 'Not found.');
  return id;
}

function checkPassword(password: string): void {
  if (password.length < PASSWORD_LIMITS.min) {
    throw new ApiError(400, `Use a password of at least ${PASSWORD_LIMITS.min} characters.`);
  }
  if (password.length > PASSWORD_LIMITS.max) {
    throw new ApiError(400, `Use a password of at most ${PASSWORD_LIMITS.max} characters.`);
  }
}

function limited(waitS: number): ApiError {
  const minutes = Math.ceil(waitS / 60);
  return new ApiError(
    429,
    `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    { 'Retry-After': String(waitS) },
  );
}

function optionalNumber(value: string | undefined, name: string, max: number): number | null {
  if (value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > max) {
    throw new ApiError(400, `${name} must be a number from 0 to ${max}.`);
  }
  return number;
}

export function createApp({ db, config, version = 'dev', now = Date.now }: AppOptions) {
  const signInLimiter = new RateLimiter({ limit: 10, windowMs: 15 * 60_000, now });
  const signInAddressLimiter = new RateLimiter({ limit: 30, windowMs: 15 * 60_000, now });
  const signupLimiter = new RateLimiter({ limit: 10, windowMs: 60 * 60_000, now });
  deleteExpired(db, now());

  const app = new Hono<{ Variables: SessionVariables }>();

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return c.json({ error: error.message }, error.status, error.headers);
    }
    if (error instanceof HTTPException) return error.getResponse();
    console.error(error);
    return c.json({ error: 'Something went wrong on the server.' }, 500);
  });

  app.use(secureHeaders({ contentSecurityPolicy: CONTENT_SECURITY_POLICY }));

  app.get('/health', (c) => c.json({ status: 'ok' }));

  const api = new Hono<{ Variables: SessionVariables }>();

  api.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: 'The request is too large.' }, 413),
    }),
  );
  api.use(sameOriginOnly(config));
  api.use(async (c, next) => {
    // Never cache personal data in shared caches.
    c.header('Cache-Control', 'no-store');
    const token = getCookie(c, SESSION_COOKIE);
    const session = token ? findSession(db, token, now()) : null;
    c.set('session', session && token ? { user: session.user, token } : null);
    if (session && token && extendSession(db, token, session, now())) {
      setSessionCookie(c, token);
    }
    await next();
  });
  const small = bodyLimit({
    maxSize: MAX_SMALL_BODY_BYTES,
    onError: (c) => c.json({ error: 'The request is too large.' }, 413),
  });

  function setSessionCookie(c: AppContext, token: string): void {
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttps(c, config),
      path: '/',
      maxAge: SESSION_LIFETIME_MS / 1000,
    });
  }

  function signIn(c: AppContext, user: User) {
    const token = createSession(db, user.id, now());
    setSessionCookie(c, token);
    return token;
  }

  // Instance and accounts ----------------------------------------------------------------------

  api.get('/instance', (c) =>
    c.json({
      version,
      signup: countUsers(db) === 0 ? 'first-user' : getSignupMode(db),
    }),
  );

  api.post('/accounts', small, async (c) => {
    const body = await readObject(c);
    const username = requireString(body, 'username', { max: 100 }).trim();
    const password = requireString(body, 'password', { max: 10_000 });
    const invite =
      body.invite === undefined || body.invite === null
        ? null
        : requireString(body, 'invite', { max: 100 });
    const wait = signupLimiter.attempt(`address:${clientAddress(c, config)}`);
    if (wait > 0) throw limited(wait);
    if (!USERNAME_PATTERN.test(username)) {
      throw new ApiError(
        400,
        'Use 3 to 32 letters, digits, dots, dashes or underscores for the username, starting and ending with a letter or digit.',
      );
    }
    checkPassword(password);
    try {
      checkSignup(db, invite, now());
      const user = createUser(
        db,
        { username, passwordHash: await hashPassword(password), invite },
        now(),
      );
      signIn(c, user);
      return c.json({ user }, 201);
    } catch (error) {
      if (error instanceof AccountError) throw new ApiError(400, error.message);
      throw error;
    }
  });

  api.post('/sessions', small, async (c) => {
    const body = await readObject(c);
    const username = requireString(body, 'username', { max: 100 }).trim();
    const password = requireString(body, 'password', { max: 10_000 });
    const wait = Math.max(
      signInAddressLimiter.attempt(`address:${clientAddress(c, config)}`),
      signInLimiter.attempt(`user:${username.toLowerCase()}`),
    );
    if (wait > 0) throw limited(wait);
    const found = findUserForSignIn(db, username);
    // Hash even for an unknown name, so the response time does not reveal which names exist.
    const ok = await verifyPassword(password, found?.passwordHash ?? (await dummyPasswordHash()));
    if (!found || !ok) throw new ApiError(401, 'Wrong username or password.');
    if (needsRehash(found.passwordHash)) {
      setPasswordHash(db, found.user.id, await hashPassword(password));
    }
    signIn(c, found.user);
    return c.json({ user: found.user });
  });

  api.delete('/sessions/current', (c) => {
    const session = c.get('session');
    if (session) deleteSession(db, session.token);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.body(null, 204);
  });

  api.get('/me', (c) => {
    const user = requireUser(c);
    return c.json({
      user,
      settings: getSettings(db, user.id),
      hasSettings: hasSettings(db, user.id),
    });
  });

  api.put('/me/settings', small, async (c) => {
    const user = requireUser(c);
    try {
      const settings = validateSettings(await readJson(c));
      setSettings(db, user.id, settings);
      return c.json({ settings });
    } catch (error) {
      if (error instanceof SettingsError) throw new ApiError(400, error.message);
      throw error;
    }
  });

  api.put('/me/password', small, async (c) => {
    const user = requireUser(c);
    const body = await readObject(c);
    const current = requireString(body, 'current', { max: 10_000 });
    const password = requireString(body, 'password', { max: 10_000 });
    const wait = signInLimiter.attempt(`user:${user.username.toLowerCase()}`);
    if (wait > 0) throw limited(wait);
    checkPassword(password);
    if (!(await verifyPassword(current, passwordHashOf(db, user.id) ?? ''))) {
      throw new ApiError(400, 'The current password is wrong.');
    }
    setPasswordHash(db, user.id, await hashPassword(password), c.get('session')!.token);
    return c.body(null, 204);
  });

  // Admin --------------------------------------------------------------------------------------

  api.get('/admin/users', (c) => {
    requireAdmin(c);
    return c.json({ users: listUsers(db), signup: getSignupMode(db) });
  });

  api.delete('/admin/users/:username', (c) => {
    const admin = requireAdmin(c);
    const user = findUser(db, c.req.param('username'));
    if (!user) throw new ApiError(404, 'No such user.');
    if (user.id === admin.id) throw new ApiError(400, 'You cannot delete your own account here.');
    try {
      deleteUser(db, user.id);
    } catch (error) {
      if (error instanceof AccountError) throw new ApiError(400, error.message);
      throw error;
    }
    return c.body(null, 204);
  });

  api.put('/admin/signup', small, async (c) => {
    requireAdmin(c);
    const body = await readObject(c);
    if (body.mode !== 'open' && body.mode !== 'invite') {
      throw new ApiError(400, 'mode must be "open" or "invite".');
    }
    setSignupMode(db, body.mode);
    return c.json({ signup: body.mode });
  });

  api.post('/admin/invites', (c) => {
    const admin = requireAdmin(c);
    const token = createInvite(db, admin.id, now());
    return c.json({ token, expiresAt: new Date(now() + INVITE_LIFETIME_MS).toISOString() }, 201);
  });

  // Workouts -----------------------------------------------------------------------------------

  api.get('/workouts', (c) => c.json({ workouts: listOwnWorkouts(db, requireUser(c).id) }));

  api.get('/workouts/saved', (c) => c.json({ workouts: listSavedWorkouts(db, requireUser(c).id) }));

  api.get('/workouts/:id', (c) => {
    const entry = getVisibleWorkout(db, requireUser(c).id, requireId(c));
    if (!entry) throw new ApiError(404, 'This workout does not exist or is private.');
    return c.json(entry);
  });

  api.put('/workouts/:id', small, async (c) => {
    const user = requireUser(c);
    const id = requireId(c);
    const body = await readObject(c);
    if (!VISIBILITIES.includes(body.visibility as Visibility)) {
      throw new ApiError(400, 'visibility must be "private", "unlisted" or "public".');
    }
    try {
      const workout = validateWorkout(body.workout);
      if (workout.id !== id) throw new ApiError(400, 'The workout id does not match the address.');
      const result = putWorkout(
        db,
        {
          ownerId: user.id,
          workout,
          visibility: body.visibility as Visibility,
          ftpW: getSettings(db, user.id).ftpW,
        },
        now(),
      );
      return c.json(getVisibleWorkout(db, user.id, id), result === 'created' ? 201 : 200);
    } catch (error) {
      if (error instanceof WorkoutError) throw new ApiError(400, error.message);
      if (error instanceof WorkoutConflict) throw new ApiError(409, error.message);
      throw error;
    }
  });

  api.delete('/workouts/:id', (c) => {
    if (!deleteWorkout(db, requireUser(c).id, requireId(c))) {
      throw new ApiError(404, 'You have no workout with this id.');
    }
    return c.body(null, 204);
  });

  api.put('/workouts/:id/save', (c) => {
    if (!saveWorkout(db, requireUser(c).id, requireId(c), now())) {
      throw new ApiError(404, 'There is no workout by someone else with this id.');
    }
    return c.body(null, 204);
  });

  api.delete('/workouts/:id/save', (c) => {
    unsaveWorkout(db, requireUser(c).id, requireId(c));
    return c.body(null, 204);
  });

  api.get('/library', (c) => {
    const user = requireUser(c);
    const q = c.req.query();
    const focus = q.focus || null;
    if (focus !== null && !isFocus(focus)) throw new ApiError(400, 'Unknown focus.');
    const sort = (q.sort || 'saves') as LibrarySort;
    if (!LIBRARY_SORTS.includes(sort)) throw new ApiError(400, 'sort must be "saves" or "new".');
    const result = searchLibrary(db, user.id, {
      text: (q.q ?? '').slice(0, 200),
      focus,
      minDurationS: optionalNumber(q.minDurationS, 'minDurationS', 86_400),
      maxDurationS: optionalNumber(q.maxDurationS, 'maxDurationS', 86_400),
      sort,
      limit: optionalNumber(q.limit, 'limit', LIBRARY_PAGE_MAX) || 20,
      offset: optionalNumber(q.offset, 'offset', 100_000) ?? 0,
    });
    return c.json(result);
  });

  // Rides --------------------------------------------------------------------------------------

  api.get('/rides', (c) => c.json({ rides: listRides(db, requireUser(c).id) }));

  api.put('/rides/:id', async (c) => {
    const user = requireUser(c);
    const id = requireId(c);
    try {
      const result = putRide(db, user.id, id, await readJson(c), now());
      return c.body(null, result === 'created' ? 201 : 200);
    } catch (error) {
      if (error instanceof RideError) throw new ApiError(400, error.message);
      if (error instanceof RideConflict) throw new ApiError(409, error.message);
      throw error;
    }
  });

  api.get('/rides/:id', (c) => {
    const json = getRideJson(db, requireUser(c).id, requireId(c));
    if (json === null) throw new ApiError(404, 'You have no ride with this id.');
    return c.body(json, 200, { 'Content-Type': 'application/json' });
  });

  api.delete('/rides/:id', (c) => {
    if (!deleteRide(db, requireUser(c).id, requireId(c))) {
      throw new ApiError(404, 'You have no ride with this id.');
    }
    return c.body(null, 204);
  });

  app.route('/api/v1', api);
  app.all('/api/*', (c) => c.json({ error: 'No such API endpoint.' }, 404));

  // The web app ---------------------------------------------------------------------------------

  if (config.webDir || config.roadsDir) {
    app.use('*', async (c, next) => {
      await next();
      // Vite puts a content hash in every file name under assets/, so they never change.
      // Everything else is checked with the server on each load, so updates show at once; for
      // the road dataset that also means a browser never mixes tiles from two builds.
      const immutable = c.req.path.startsWith('/assets/') && c.res.status === 200;
      c.res.headers.set(
        'Cache-Control',
        immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    });
  }
  // The road dataset, read in pieces with range requests.
  if (config.roadsDir) {
    app.use(
      '/roads/*',
      serveStatic({
        root: config.roadsDir,
        rewriteRequestPath: (path) => path.replace(/^\/roads/, ''),
      }),
    );
  }
  if (config.webDir) {
    const root = config.webDir;
    app.use('*', serveStatic({ root }));
    // A missing dataset is missing, not the app.
    app.all('/roads/*', (c) => c.text('Not found', 404));
    // Any other page address is the app itself, which reads the rest from the URL.
    app.get('*', serveStatic({ root, path: 'index.html' }));
  } else if (config.roadsDir) {
    app.all('/roads/*', (c) => c.text('Not found', 404));
  }

  return app;
}
