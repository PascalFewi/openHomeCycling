import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createApp } from './app.ts';
import { openDatabase } from './db.ts';
import { Client, ride, testApp, workout } from './test-client.ts';

async function adminAndApp(options: Parameters<typeof testApp>[0] = {}) {
  const { app, db } = testApp(options);
  const admin = new Client(app);
  expect((await admin.signUp('anna')).status).toBe(201);
  return { app, db, admin };
}

async function invited(app: ReturnType<typeof testApp>['app'], admin: Client, name: string) {
  const { token } = await admin.json<{ token: string }>('POST', '/api/v1/admin/invites');
  const client = new Client(app);
  expect((await client.signUp(name, token)).status).toBe(201);
  return client;
}

describe('instance', () => {
  test('health and instance information need no account', async () => {
    const { app } = testApp();
    const client = new Client(app);
    expect(await client.json('GET', '/health')).toEqual({ status: 'ok' });
    expect(await client.json('GET', '/api/v1/instance')).toEqual({
      version: 'test',
      signup: 'first-user',
    });
  });

  test('unknown API addresses are a JSON 404', async () => {
    const { app } = testApp();
    const response = await new Client(app).get('/api/v1/nothing');
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'No such API endpoint.' });
  });

  test('responses carry security headers and are not cached', async () => {
    const { app } = testApp();
    const response = await new Client(app).get('/api/v1/instance');
    const policy = response.headers.get('content-security-policy');
    expect(policy).toContain("default-src 'self'");
    // Terrain for the 3D view.
    expect(policy).toMatch(/connect-src [^;]*https:\/\/tiles\.mapterhorn\.com/);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('accounts', () => {
  test('the first account is the admin, and later ones need an invite by default', async () => {
    const { app, admin } = await adminAndApp();
    expect((await admin.json<{ user: { role: string } }>('GET', '/api/v1/me')).user.role).toBe(
      'admin',
    );
    expect(await admin.json('GET', '/api/v1/instance')).toMatchObject({ signup: 'invite' });

    const stranger = new Client(app);
    const refused = await stranger.signUp('bert');
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error: 'You need an invite link to create an account here.',
    });

    const bert = await invited(app, admin, 'bert');
    expect((await bert.json<{ user: { role: string } }>('GET', '/api/v1/me')).user.role).toBe(
      'member',
    );
  });

  test('an invite works once', async () => {
    const { app, admin } = await adminAndApp();
    const { token } = await admin.json<{ token: string }>('POST', '/api/v1/admin/invites');
    expect((await new Client(app).signUp('bert', token)).status).toBe(201);
    const second = await new Client(app).signUp('carla', token);
    expect(second.status).toBe(400);
    expect(await second.json()).toEqual({
      error: 'This invite link has been used or has expired. Ask for a new one.',
    });
  });

  test('an invite expires after a week', async () => {
    let time = Date.parse('2026-12-02T10:00:00Z');
    const { app, admin } = await adminAndApp({ now: () => time });
    const { token } = await admin.json<{ token: string }>('POST', '/api/v1/admin/invites');
    time += 7 * 24 * 3600 * 1000 + 1;
    expect((await new Client(app).signUp('bert', token)).status).toBe(400);
  });

  test('the admin can open sign-up to everyone', async () => {
    const { app, admin } = await adminAndApp();
    await admin.json('PUT', '/api/v1/admin/signup', { mode: 'open' });
    expect((await new Client(app).signUp('bert')).status).toBe(201);
  });

  test('usernames are checked and unique without regard to case', async () => {
    const { app, admin } = await adminAndApp();
    await admin.json('PUT', '/api/v1/admin/signup', { mode: 'open' });
    for (const bad of ['ab', 'a b c', '-anna', 'x'.repeat(33), 'émile']) {
      expect((await new Client(app).signUp(bad)).status).toBe(400);
    }
    const taken = await new Client(app).signUp('ANNA');
    expect(await taken.json()).toEqual({ error: 'That username is taken.' });
  });

  test('passwords need 8 to 256 characters and nothing else', async () => {
    const { app } = testApp();
    const client = new Client(app);
    const short = await client.post('/api/v1/accounts', { username: 'anna', password: '1234567' });
    expect(await short.json()).toEqual({ error: 'Use a password of at least 8 characters.' });
    const ok = await client.post('/api/v1/accounts', { username: 'anna', password: 'aaaaaaaa' });
    expect(ok.status).toBe(201);
  });

  test('the session cookie is HttpOnly, Lax, and Secure only over HTTPS', async () => {
    const { app } = testApp();
    const response = await new Client(app).signUp('anna');
    const cookie = response.headers.get('set-cookie')!;
    expect(cookie).toMatch(/^ohc_session=[\w-]{43};/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('Secure');

    const behindProxy = testApp({ publicOrigin: 'https://bike.example.ts.net' });
    const secure = await new Client(behindProxy.app).signUp('anna');
    expect(secure.headers.get('set-cookie')).toContain('Secure');
  });

  test('the database keeps only a hash of the session token', async () => {
    const { db, admin } = await adminAndApp();
    const token = admin.cookie!.split('=')[1]!;
    const rows = db.prepare('SELECT token_hash FROM sessions').all() as { token_hash: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).not.toContain(token);
    expect(rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  test('sign in, sign out', async () => {
    const { app } = await adminAndApp();
    const client = new Client(app);
    expect((await client.get('/api/v1/me')).status).toBe(401);
    expect((await client.signIn('Anna', 'anna-password')).status).toBe(200);
    expect((await client.get('/api/v1/me')).status).toBe(200);
    const token = client.cookie;
    expect((await client.delete('/api/v1/sessions/current')).status).toBe(204);
    expect(client.cookie).toBeNull();
    // The old token is no use either.
    client.cookie = token;
    expect((await client.get('/api/v1/me')).status).toBe(401);
  });

  test('a wrong password and an unknown user get the same answer', async () => {
    const { app } = await adminAndApp();
    const wrong = await new Client(app).signIn('anna', 'not-her-password');
    const unknown = await new Client(app).signIn('nobody', 'whatever-password');
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
  });

  test('sign-in attempts per username are limited', async () => {
    const { app } = await adminAndApp();
    for (let i = 0; i < 10; i++) await new Client(app).signIn('anna', 'guess-number-' + i);
    const blocked = await new Client(app).signIn('anna');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    // Other accounts are not affected.
    expect((await new Client(app).signIn('nobody', 'something')).status).toBe(401);
  });

  test('sessions last 30 days and are extended when used', async () => {
    let time = Date.parse('2026-12-02T10:00:00Z');
    const { app, admin } = await adminAndApp({ now: () => time });
    time += 20 * 24 * 3600 * 1000;
    expect((await admin.get('/api/v1/me')).status).toBe(200);
    time += 20 * 24 * 3600 * 1000;
    expect((await admin.get('/api/v1/me')).status).toBe(200);
    time += 31 * 24 * 3600 * 1000;
    expect((await admin.get('/api/v1/me')).status).toBe(401);
    expect(app).toBeDefined();
  });

  test('changing the password ends the other sessions', async () => {
    const { app, admin } = await adminAndApp();
    const laptop = new Client(app);
    await laptop.signIn('anna');
    const wrong = await admin.put('/api/v1/me/password', {
      current: 'nope',
      password: 'new-password',
    });
    expect(wrong.status).toBe(400);
    const changed = await admin.put('/api/v1/me/password', {
      current: 'anna-password',
      password: 'new-password',
    });
    expect(changed.status).toBe(204);
    expect((await admin.get('/api/v1/me')).status).toBe(200);
    expect((await laptop.get('/api/v1/me')).status).toBe(401);
    expect((await new Client(app).signIn('anna', 'new-password')).status).toBe(200);
  });

  test('only the admin manages users, and deleting one removes their data', async () => {
    const { app, admin, db } = await adminAndApp();
    const bert = await invited(app, admin, 'bert');
    expect((await bert.get('/api/v1/admin/users')).status).toBe(403);
    expect((await bert.post('/api/v1/admin/invites')).status).toBe(403);
    await bert.json('PUT', '/api/v1/workouts/w-1', {
      workout: workout('w-1'),
      visibility: 'public',
    });

    const { users } = await admin.json<{ users: { username: string }[] }>(
      'GET',
      '/api/v1/admin/users',
    );
    expect(users.map((u) => u.username)).toEqual(['anna', 'bert']);
    expect((await admin.delete('/api/v1/admin/users/anna')).status).toBe(400);
    expect((await admin.delete('/api/v1/admin/users/bert')).status).toBe(204);
    expect((await bert.get('/api/v1/me')).status).toBe(401);
    expect(db.prepare('SELECT COUNT(*) AS n FROM workouts').get()).toEqual({ n: 0 });
  });
});

describe('request checks', () => {
  test('requests from other sites are refused', async () => {
    const { admin } = await adminAndApp();
    const body = { workout: workout('w-1'), visibility: 'private' };
    const crossSite = await admin.request('PUT', '/api/v1/workouts/w-1', body, {
      'sec-fetch-site': 'cross-site',
    });
    expect(crossSite.status).toBe(403);
    const otherOrigin = await admin.request('PUT', '/api/v1/workouts/w-1', body, {
      origin: 'https://evil.example',
    });
    expect(otherOrigin.status).toBe(403);
    const sameOrigin = await admin.request('PUT', '/api/v1/workouts/w-1', body, {
      'sec-fetch-site': 'same-origin',
      origin: 'http://localhost',
    });
    expect(sameOrigin.status).toBe(201);
  });

  test('the public address counts as the same origin behind a proxy', async () => {
    const { admin } = await adminAndApp({ publicOrigin: 'https://bike.example.ts.net' });
    const response = await admin.request(
      'PUT',
      '/api/v1/workouts/w-1',
      { workout: workout('w-1'), visibility: 'private' },
      { origin: 'https://bike.example.ts.net' },
    );
    expect(response.status).toBe(201);
  });

  test('bodies must be JSON', async () => {
    const { admin } = await adminAndApp();
    const form = await admin.request('PUT', '/api/v1/me/settings', 'ftpW=300', {
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(form.status).toBe(415);
    const broken = await admin.request('PUT', '/api/v1/me/settings', '{', {});
    expect(broken.status).toBe(400);
  });

  test('large bodies are refused', async () => {
    const { admin } = await adminAndApp();
    const huge = workout('w-1', { description: 'x'.repeat(300_000) });
    const response = await admin.put('/api/v1/workouts/w-1', {
      workout: huge,
      visibility: 'private',
    });
    expect(response.status).toBe(413);
  });
});

describe('settings', () => {
  test('are stored per user and validated', async () => {
    const { app, admin } = await adminAndApp();
    const before = await admin.json<{ hasSettings: boolean; settings: { ftpW: number } }>(
      'GET',
      '/api/v1/me',
    );
    expect(before.hasSettings).toBe(false);
    expect(before.settings.ftpW).toBe(200);

    const settings = {
      riderMassKg: 68,
      bikeMassKg: 8,
      ftpW: 260,
      maxHeartRateBpm: 188,
      trainerDifficulty: 0.7,
      maxTrainerGrade: 0.12,
      units: 'imperial',
    };
    expect(await admin.json('PUT', '/api/v1/me/settings', settings)).toEqual({ settings });
    expect(await admin.json('GET', '/api/v1/me')).toMatchObject({ hasSettings: true, settings });

    const bad = await admin.put('/api/v1/me/settings', { ...settings, riderMassKg: 5 });
    expect(bad.status).toBe(400);

    const bert = await invited(app, admin, 'bert');
    expect(
      (await bert.json<{ settings: { ftpW: number } }>('GET', '/api/v1/me')).settings.ftpW,
    ).toBe(200);
  });
});

describe('workouts', () => {
  test('create, read, update and delete your own', async () => {
    const { admin } = await adminAndApp();
    const created = await admin.put('/api/v1/workouts/w-1', {
      workout: workout('w-1'),
      visibility: 'private',
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      workout: workout('w-1'),
      visibility: 'private',
      owner: 'anna',
      mine: true,
      durationS: 1620,
      focus: 'threshold',
      saves: 0,
      saved: false,
    });

    const renamed = workout('w-1', { name: 'Renamed' });
    const updated = await admin.put('/api/v1/workouts/w-1', {
      workout: renamed,
      visibility: 'public',
    });
    expect(updated.status).toBe(200);
    const { workouts } = await admin.json<{ workouts: { workout: { name: string } }[] }>(
      'GET',
      '/api/v1/workouts',
    );
    expect(workouts.map((e) => e.workout.name)).toEqual(['Renamed']);

    expect((await admin.delete('/api/v1/workouts/w-1')).status).toBe(204);
    expect((await admin.delete('/api/v1/workouts/w-1')).status).toBe(404);
  });

  test('invalid workouts and mismatched ids are refused', async () => {
    const { admin } = await adminAndApp();
    const invalid = await admin.put('/api/v1/workouts/w-1', {
      workout: { ...workout('w-1'), steps: [{ type: 'steady', durationS: -5, power: 1 }] },
      visibility: 'private',
    });
    expect(invalid.status).toBe(400);
    const mismatch = await admin.put('/api/v1/workouts/w-2', {
      workout: workout('w-1'),
      visibility: 'private',
    });
    expect(await mismatch.json()).toEqual({ error: 'The workout id does not match the address.' });
    const visibility = await admin.put('/api/v1/workouts/w-1', {
      workout: workout('w-1'),
      visibility: 'friends',
    });
    expect(visibility.status).toBe(400);
  });

  test('private, unlisted and public', async () => {
    const { app, admin } = await adminAndApp();
    const bert = await invited(app, admin, 'bert');
    for (const visibility of ['private', 'unlisted', 'public']) {
      await admin.json('PUT', `/api/v1/workouts/${visibility}`, {
        workout: workout(visibility, { name: `A ${visibility} one` }),
        visibility,
      });
    }
    expect((await bert.get('/api/v1/workouts/private')).status).toBe(404);
    expect((await bert.get('/api/v1/workouts/unlisted')).status).toBe(200);
    expect((await bert.get('/api/v1/workouts/public')).status).toBe(200);
    const library = await bert.json<{ total: number; entries: { workout: { id: string } }[] }>(
      'GET',
      '/api/v1/library',
    );
    expect(library.entries.map((e) => e.workout.id)).toEqual(['public']);
    // Nobody outside the instance sees anything.
    expect((await new Client(app).get('/api/v1/workouts/public')).status).toBe(401);
    expect((await new Client(app).get('/api/v1/library')).status).toBe(401);
  });

  test("someone else's workout cannot be overwritten or deleted", async () => {
    const { app, admin } = await adminAndApp();
    const bert = await invited(app, admin, 'bert');
    await admin.json('PUT', '/api/v1/workouts/w-1', {
      workout: workout('w-1'),
      visibility: 'public',
    });
    const overwrite = await bert.put('/api/v1/workouts/w-1', {
      workout: workout('w-1', { name: 'Mine now' }),
      visibility: 'public',
    });
    expect(overwrite.status).toBe(409);
    expect((await bert.delete('/api/v1/workouts/w-1')).status).toBe(404);
    expect(
      (await admin.json<{ workout: { name: string } }>('GET', '/api/v1/workouts/w-1')).workout.name,
    ).toBe('Over-unders');
  });

  test('❤ saves, counts, and follows the owner taking a workout private', async () => {
    const { app, admin } = await adminAndApp();
    const bert = await invited(app, admin, 'bert');
    await admin.json('PUT', '/api/v1/workouts/w-1', {
      workout: workout('w-1'),
      visibility: 'public',
    });

    expect((await admin.put('/api/v1/workouts/w-1/save')).status).toBe(404);
    expect((await bert.put('/api/v1/workouts/w-1/save')).status).toBe(204);
    expect((await bert.put('/api/v1/workouts/w-1/save')).status).toBe(204);
    const saved = await bert.json<{ workouts: { saves: number; saved: boolean }[] }>(
      'GET',
      '/api/v1/workouts/saved',
    );
    expect(saved.workouts).toMatchObject([{ saves: 1, saved: true, mine: false, owner: 'anna' }]);

    await admin.json('PUT', '/api/v1/workouts/w-1', {
      workout: workout('w-1'),
      visibility: 'private',
    });
    expect(
      (await bert.json<{ workouts: unknown[] }>('GET', '/api/v1/workouts/saved')).workouts,
    ).toEqual([]);

    await admin.json('PUT', '/api/v1/workouts/w-1', {
      workout: workout('w-1'),
      visibility: 'public',
    });
    expect((await bert.delete('/api/v1/workouts/w-1/save')).status).toBe(204);
    expect(
      (await bert.json<{ workouts: unknown[] }>('GET', '/api/v1/workouts/saved')).workouts,
    ).toEqual([]);
  });
});

describe('library', () => {
  async function stocked() {
    const { app, admin } = await adminAndApp();
    const bert = await invited(app, admin, 'bert');
    const carla = await invited(app, admin, 'carla');
    const put = (client: Client, id: string, extra: Parameters<typeof workout>[1]) =>
      client.json('PUT', `/api/v1/workouts/${id}`, {
        workout: workout(id, extra),
        visibility: 'public',
      });
    await put(admin, 'easy', {
      name: 'Easy hour',
      description: 'Zone 2',
      tags: ['base'],
      steps: [{ type: 'steady', durationS: 3600, power: 0.65 }],
    });
    await put(bert, 'over', { name: 'Over-unders' });
    await put(bert, 'sprints', {
      name: '100% sprints',
      tags: [],
      steps: [
        {
          type: 'intervals',
          repeat: 6,
          onDurationS: 15,
          offDurationS: 285,
          onPower: 2,
          offPower: 0.55,
        },
      ],
    });
    await carla.json('PUT', '/api/v1/workouts/over/save');
    await admin.json('PUT', '/api/v1/workouts/over/save');
    await carla.json('PUT', '/api/v1/workouts/easy/save');
    return { carla };
  }

  const ids = (result: { entries: { workout: { id: string } }[] }) =>
    result.entries.map((e) => e.workout.id);

  test('sorted by saves or by date', async () => {
    const { carla } = await stocked();
    const bySaves = await carla.json<{ total: number; entries: never[] }>('GET', '/api/v1/library');
    expect(bySaves.total).toBe(3);
    expect(ids(bySaves)).toEqual(['over', 'easy', 'sprints']);
    expect(ids(await carla.json('GET', '/api/v1/library?sort=new'))).toEqual([
      'sprints',
      'over',
      'easy',
    ]);
    expect(bySaves.entries[0]).toMatchObject({ saves: 2, saved: true, owner: 'bert' });
  });

  test('searched by name, description, tags and owner', async () => {
    const { carla } = await stocked();
    const search = async (q: string) =>
      ids(await carla.json('GET', `/api/v1/library?q=${encodeURIComponent(q)}`)).sort();
    expect(await search('zone')).toEqual(['easy']);
    expect(await search('BASE')).toEqual(['easy']);
    expect(await search('bert')).toEqual(['over', 'sprints']);
    expect(await search('bert sprints')).toEqual(['sprints']);
    // Wildcards in the search are plain text.
    expect(await search('100%')).toEqual(['sprints']);
    expect(await search('%')).toEqual(['sprints']);
    expect(await search('_')).toEqual([]);
  });

  test('filtered by focus and duration, and paged', async () => {
    const { carla } = await stocked();
    expect(ids(await carla.json('GET', '/api/v1/library?focus=anaerobic'))).toEqual(['sprints']);
    expect(ids(await carla.json('GET', '/api/v1/library?focus=endurance'))).toEqual(['easy']);
    expect(ids(await carla.json('GET', '/api/v1/library?maxDurationS=2400'))).toEqual([
      'over',
      'sprints',
    ]);
    expect(ids(await carla.json('GET', '/api/v1/library?minDurationS=3000&sort=new'))).toEqual([
      'easy',
    ]);
    const page = await carla.json<{ total: number }>('GET', '/api/v1/library?limit=1&offset=1');
    expect(page.total).toBe(3);
    expect(ids(page as never)).toEqual(['easy']);
    expect((await carla.get('/api/v1/library?focus=fun')).status).toBe(400);
    expect((await carla.get('/api/v1/library?limit=500')).status).toBe(400);
  });
});

describe('rides', () => {
  test('upload, list, download and delete', async () => {
    const { admin } = await adminAndApp();
    expect((await admin.put('/api/v1/rides/ride-1', ride())).status).toBe(201);
    // Uploading again is harmless.
    expect((await admin.put('/api/v1/rides/ride-1', ride())).status).toBe(200);
    await admin.json(
      'PUT',
      '/api/v1/rides/ride-2',
      ride({ startedAt: '2026-12-03T10:00:00Z', test: 'ramp' }),
    );

    const { rides } = await admin.json<{ rides: { id: string; test?: string }[] }>(
      'GET',
      '/api/v1/rides',
    );
    expect(rides.map((r) => r.id)).toEqual(['ride-2', 'ride-1']);
    expect(rides[0]).toMatchObject({
      routeName: 'Flat road',
      startedAt: '2026-12-03T10:00:00.000Z',
      hasTrack: false,
      test: 'ramp',
      summary: { avgPowerW: 200 },
    });

    expect(await admin.json('GET', '/api/v1/rides/ride-1')).toEqual(ride());
    expect((await admin.delete('/api/v1/rides/ride-1')).status).toBe(204);
    expect((await admin.get('/api/v1/rides/ride-1')).status).toBe(404);
  });

  test('only known fields are kept, and broken rides are refused', async () => {
    const { admin } = await adminAndApp();
    await admin.json('PUT', '/api/v1/rides/ride-1', ride({ secret: 'x' }));
    expect(await admin.json('GET', '/api/v1/rides/ride-1')).not.toHaveProperty('secret');

    const noSummary = await admin.put('/api/v1/rides/ride-2', ride({ summary: null }));
    expect(await noSummary.json()).toEqual({ error: 'summary must be an object' });
    const badSample = ride();
    (badSample.recording.samples[0] as Record<string, unknown>).powerW = 'lots';
    expect((await admin.put('/api/v1/rides/ride-3', badSample)).status).toBe(400);
    expect((await admin.put('/api/v1/rides/ride-4', ride({ startedAt: 'yesterday' }))).status).toBe(
      400,
    );
  });

  test('rides are private to their rider', async () => {
    const { app, admin } = await adminAndApp();
    const bert = await invited(app, admin, 'bert');
    await admin.json('PUT', '/api/v1/rides/ride-1', ride());
    expect((await bert.get('/api/v1/rides/ride-1')).status).toBe(404);
    expect((await bert.put('/api/v1/rides/ride-1', ride())).status).toBe(409);
    expect((await bert.delete('/api/v1/rides/ride-1')).status).toBe(404);
    expect(await bert.json('GET', '/api/v1/rides')).toEqual({ rides: [] });
  });
});

describe('web app', () => {
  function webDir() {
    const dir = mkdtempSync(join(tmpdir(), 'ohc-web-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>app</title>');
    writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
    return dir;
  }

  test('is served, with the app for any page address and long caching for assets', async () => {
    const { app } = testApp({ webDir: webDir() });
    const client = new Client(app);
    const index = await client.get('/');
    expect(await index.text()).toContain('<title>app</title>');
    expect(index.headers.get('cache-control')).toBe('no-cache');
    const asset = await client.get('/assets/index-abc123.js');
    expect(asset.headers.get('cache-control')).toContain('immutable');
    expect(await (await client.get('/library')).text()).toContain('<title>app</title>');
    expect((await client.get('/api/v1/nope')).status).toBe(404);
    expect((await client.get('/../package.json')).status).toBe(200);
    expect(await (await client.get('/../package.json')).text()).toContain('<title>app</title>');
  });

  test('serves the road dataset in pieces, and a missing one as missing', async () => {
    const dir = webDir();
    mkdirSync(join(dir, 'roads'));
    writeFileSync(join(dir, 'roads', 'roads-switzerland.pmtiles'), '0123456789');
    const { app } = testApp({ webDir: dir });
    const client = new Client(app);
    const part = await client.request('GET', '/roads/roads-switzerland.pmtiles', undefined, {
      range: 'bytes=2-5',
    });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await part.text()).toBe('2345');
    expect(part.headers.get('cache-control')).toBe('no-cache');
    expect((await client.get('/roads/other.pmtiles')).status).toBe(404);
  });

  test('can take the road dataset from its own folder', async () => {
    const roads = mkdtempSync(join(tmpdir(), 'ohc-roads-'));
    writeFileSync(join(roads, 'roads-switzerland.pmtiles'), 'newer');
    const db = openDatabase(':memory:');
    const app = createApp({
      db,
      config: { trustProxy: false, publicOrigin: null, webDir: webDir(), roadsDir: roads },
    });
    const response = await app.request('http://localhost/roads/roads-switzerland.pmtiles');
    expect(await response.text()).toBe('newer');
    expect((await app.request('http://localhost/roads/nope.pmtiles')).status).toBe(404);
    expect(await (await app.request('http://localhost/')).text()).toContain('<title>app</title>');
  });
});
