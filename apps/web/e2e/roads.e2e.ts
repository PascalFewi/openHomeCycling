import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { isolateFromNetwork } from './fixtures.ts';

/**
 * Free riding and route planning on a small road dataset around Linthal and the Klausenpass
 * road (e2e/fixtures/roads-linthal.pmtiles, built with `--region test-linthal`). The map is
 * blocked, so places are chosen with the place buttons.
 */

const number = (page: Page, testId: string) => async () =>
  Number((await page.getByTestId(testId).textContent()) ?? Number.NaN);

test.beforeEach(async ({ page }) => {
  await isolateFromNetwork(page);
});

test('free ride from Linthal, choosing the way at a junction', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Use simulated trainer' }).click();
  await page.getByRole('link', { name: 'Choose where to start' }).click();

  await expect(page.getByRole('heading', { name: 'Ride anywhere' })).toBeVisible();
  await page.getByRole('button', { name: 'Linthal, foot of the Klausenpass' }).click();
  await expect(page.getByTestId('free-start')).toContainText('Start on');
  await page.getByRole('button', { name: 'Start here' }).click();

  await expect(page.getByRole('radio', { name: /Free ride/ })).toBeChecked();
  await page.getByRole('button', { name: /^Ride a free ride from / }).click();
  await expect(page.getByTestId('ride-status')).toHaveText('Ready');
  const ways = page.getByRole('group', { name: 'Which way' });
  await expect(ways).toBeVisible();
  await expect(page.getByTestId('junction-distance')).toContainText(/in \d/);

  await page.getByRole('button', { name: 'Start' }).click();
  await expect.poll(number(page, 'hud-distance'), { timeout: 15_000 }).toBeGreaterThan(0.01);

  // Take a road the path would not take, at a junction that is not too close.
  await expect(async () => {
    const other = ways.locator('button[aria-pressed="false"]:not([disabled])').first();
    await expect(other).toBeVisible({ timeout: 500 });
    const label = (await other.getAttribute('aria-label'))!;
    await other.click();
    await expect(ways.getByRole('button', { name: label, pressed: true })).toBeVisible({
      timeout: 1000,
    });
  }).toPass({ timeout: 30_000 });

  // The same ride in 3D, and back with the keyboard.
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await expect(page.getByTestId('view-3d')).toBeVisible();
  await expect(page.getByTestId('map')).toHaveCount(0);
  await page.keyboard.press('v');
  await expect(page.getByTestId('map')).toBeVisible();

  // Riding on: the road ahead keeps being planned, so the ride does not end by itself.
  const before = await number(page, 'hud-distance')();
  await expect.poll(number(page, 'hud-distance'), { timeout: 15_000 }).toBeGreaterThan(before);
  await expect(page.getByTestId('ride-status')).toHaveText('Riding');

  await page.getByRole('button', { name: 'Finish' }).click();
  await page.getByRole('button', { name: 'Yes, finish ride' }).click();
  await expect(page.getByRole('heading', { name: 'Ride complete' })).toBeVisible();

  // The exported track follows the roads ridden, in Linthal.
  const gpxPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download GPX' }).click();
  const gpx = await readFile(await (await gpxPromise).path(), 'utf8');
  const lats = [...gpx.matchAll(/lat="([\d.]+)"/g)].map((m) => Number(m[1]));
  expect(lats.length).toBeGreaterThan(5);
  for (const lat of lats) expect(lat).toBeCloseTo(46.92, 1);
});

test('plan a route up the Klausenpass road and choose it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Plan a route on the map' }).click();
  await expect(page.getByRole('heading', { name: 'Plan a route' })).toBeVisible();

  await page.getByRole('button', { name: 'Linthal, foot of the Klausenpass' }).click();
  await expect(page.getByTestId('plan-from')).toHaveText('Linthal');
  await page.getByRole('button', { name: 'Urnerboden, on the Klausenpass' }).click();
  await expect(page.getByTestId('plan-to')).toHaveText('Urnerboden');

  await page.getByRole('radio', { name: 'Least climbing' }).check();
  await page.getByRole('button', { name: 'Plan route' }).click();
  // About 14 km up from 650 m to 1370 m.
  await expect(page.getByTestId('plan-result')).toHaveText(
    /^1[0-9]\.\d km · [5-9]\d\d m climbing$/,
    {
      timeout: 15_000,
    },
  );

  await expect(page.getByLabel('Name')).toHaveValue('Linthal to Urnerboden');
  await page.getByRole('button', { name: 'Save and choose this route' }).click();

  const route = page.getByRole('radio', { name: /Linthal to Urnerboden/ });
  await expect(route).toBeChecked();
  await expect(page.getByText(/m climbing · planned/)).toBeVisible();
});

test('without the dataset there is no free riding, and the map pages say why', async ({ page }) => {
  await page.route('**/roads-linthal.pmtiles', (route) => route.fulfill({ status: 404 }));
  await page.goto('/');
  await expect(page.getByRole('radio', { name: /Furkapass/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Free ride/ })).toHaveCount(0);
  await page.goto('/#/free');
  await expect(page.getByRole('alert')).toContainText('need the road dataset');
});
