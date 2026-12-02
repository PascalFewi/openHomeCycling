/**
 * Test helpers: an app on an in-memory database, and a client that keeps its session cookie
 * like a browser would.
 */
import type { Workout } from '@ohc/core';
import { createApp } from './app.ts';
import { openDatabase } from './db.ts';

export function testApp(
  options: { publicOrigin?: string | null; webDir?: string | null; now?: () => number } = {},
) {
  const db = openDatabase(':memory:');
  const app = createApp({
    db,
    config: {
      trustProxy: false,
      publicOrigin: options.publicOrigin ?? null,
      webDir: options.webDir ?? null,
    },
    version: 'test',
    now: options.now,
  });
  return { db, app };
}

type App = ReturnType<typeof testApp>['app'];

export class Client {
  readonly #app: App;
  cookie: string | null = null;

  constructor(app: App) {
    this.#app = app;
  }

  async request(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const init: RequestInit = { method, headers: { ...headers } };
    const h = init.headers as Record<string, string>;
    if (this.cookie) h.cookie = this.cookie;
    if (body !== undefined) {
      h['content-type'] ??= 'application/json';
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const response = await this.#app.request(`http://localhost${path}`, init);
    const set = response.headers.get('set-cookie');
    if (set) {
      const [pair] = set.split(';');
      this.cookie = /=$/.test(pair!) || /Max-Age=0/i.test(set) ? null : pair!;
    }
    return response;
  }

  get = (path: string) => this.request('GET', path);
  post = (path: string, body?: unknown) => this.request('POST', path, body);
  put = (path: string, body?: unknown) => this.request('PUT', path, body);
  delete = (path: string) => this.request('DELETE', path);

  async json<T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await this.request(method, path, body);
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    }
    const text = await response.text();
    return (text ? JSON.parse(text) : {}) as T;
  }

  /** Create an account (and stay signed in to it). */
  async signUp(username: string, invite: string | null = null) {
    return this.request('POST', '/api/v1/accounts', {
      username,
      password: `${username}-password`,
      invite,
    });
  }

  async signIn(username: string, password = `${username}-password`) {
    return this.request('POST', '/api/v1/sessions', { username, password });
  }
}

export function workout(id: string, extra: Partial<Workout> = {}): Workout {
  return {
    version: 1,
    id,
    name: 'Over-unders',
    description: 'Threshold with surges',
    author: '',
    tags: ['threshold'],
    powerUnit: 'ftp',
    steps: [
      { type: 'ramp', role: 'warmup', durationS: 600, from: 0.45, to: 0.7 },
      {
        type: 'intervals',
        repeat: 4,
        onDurationS: 120,
        offDurationS: 60,
        onPower: 1.05,
        offPower: 0.95,
      },
      { type: 'ramp', role: 'cooldown', durationS: 300, from: 0.6, to: 0.4 },
    ],
    ...extra,
  };
}

export function ride(extra: Record<string, unknown> = {}) {
  const samples = Array.from({ length: 3 }, (_, i) => ({
    elapsedS: i + 1,
    distanceM: 8 * (i + 1),
    positionM: 8 * (i + 1),
    speedMps: 8,
    elevationM: 500,
    grade: 0.01,
    powerW: 200,
    cadenceRpm: i === 0 ? null : 90,
    heartRateBpm: null,
  }));
  return {
    routeId: null,
    routeName: 'Flat road',
    track: null,
    startedAt: '2026-12-02T10:00:00.000Z',
    recording: {
      samples,
      events: [
        { type: 'start', elapsedS: 0 },
        { type: 'finish', elapsedS: 3 },
      ],
    },
    summary: {
      elapsedS: 3,
      movingS: 3,
      distanceM: 24,
      ascentM: 0,
      avgSpeedMps: 8,
      avgPowerW: 200,
      maxPowerW: 200,
      workKJ: 0.6,
    },
    ...extra,
  };
}
