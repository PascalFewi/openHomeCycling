import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { isolateFromNetwork, sampleGpx } from './fixtures.ts';

const number = (page: Page, testId: string) => async () =>
  Number((await page.getByTestId(testId).textContent()) ?? Number.NaN);

test.beforeEach(async ({ page }) => {
  await isolateFromNetwork(page);
});

test('ride a demo route with the simulated trainer and download the FIT file', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Furkapass from Gletsch')).toBeVisible();

  const rideButton = page.getByRole('button', { name: /^Ride |Choose a route/ });
  await expect(rideButton).toBeDisabled();

  await page.getByRole('button', { name: 'Use simulated trainer' }).click();
  await page.getByRole('radio', { name: /Furkapass from Gletsch/ }).check();
  await page.getByRole('button', { name: 'Ride Furkapass from Gletsch' }).click();

  await expect(page.getByTestId('ride-status')).toHaveText('Ready');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByTestId('ride-status')).toHaveText('Riding');

  // The rider moves, and the trainer is given half the road gradient (default difficulty 50 %).
  await expect.poll(number(page, 'hud-distance'), { timeout: 15_000 }).toBeGreaterThan(0.005);
  await expect.poll(number(page, 'hud-power')).toBeGreaterThan(150);
  await expect.poll(async () => Math.abs(await number(page, 'hud-grade')())).toBeGreaterThan(0.5);
  const road = await number(page, 'hud-grade')();
  const felt = await number(page, 'hud-felt-grade')();
  expect(felt).toBeCloseTo(road / 2, 0);

  // The map failed to load (tiles are blocked in tests); the ride must carry on regardless.
  await expect(page.getByText(/map could not be loaded|map cannot be shown/)).toBeVisible({
    timeout: 15_000,
  });

  await page.keyboard.press('Space');
  await expect(page.getByTestId('ride-status')).toHaveText('Paused');
  const pausedAt = await page.getByTestId('hud-distance').textContent();
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('hud-distance')).toHaveText(pausedAt!);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('ride-status')).toHaveText('Riding');
  await page.waitForTimeout(1200);

  await page.getByRole('button', { name: 'Finish' }).click();
  await page.getByRole('button', { name: 'Yes, finish ride' }).click();
  await expect(page.getByRole('heading', { name: 'Ride complete' })).toBeVisible();
  await expect.poll(number(page, 'summary-distance')).toBeGreaterThan(0);

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download FIT' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^openHomeCycling-.*-furkapass-from-gletsch\.fit$/);
  const bytes = await readFile(await download.path());
  expect(bytes[0]).toBe(14);
  expect(bytes.subarray(8, 12).toString('latin1')).toBe('.FIT');
  expect(bytes.readUInt32LE(4)).toBe(bytes.length - 16);

  const gpxPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download GPX' }).click();
  const gpx = await readFile(await (await gpxPromise).path(), 'utf8');
  expect(gpx).toContain('<trkpt');

  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('heading', { name: 'openHomeCycling' })).toBeVisible();
  // The trainer is still connected for the next ride.
  await expect(page.getByTestId('trainer-name')).toHaveText('Simulated trainer');
});

test('import a GPX file, ride it, and remove it', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Import GPX…').setInputFiles({
    name: 'bern.gpx',
    mimeType: 'application/gpx+xml',
    buffer: sampleGpx(),
  });
  await expect(page.getByTestId('import-message')).toHaveText('Imported “Bern test loop”.');
  const imported = page.getByRole('radio', { name: /Bern test loop/ });
  await expect(imported).toBeChecked();
  await expect(page.getByText(/1\.0 km · \d+ m climbing · imported/)).toBeVisible();

  // Imported routes survive a reload.
  await page.reload();
  await expect(imported).toBeVisible();

  await page.getByRole('button', { name: 'Use simulated trainer' }).click();
  await imported.check();
  await page.getByRole('button', { name: 'Ride Bern test loop' }).click();
  await expect(page.getByTestId('ride-status')).toHaveText('Ready');
  await page.getByRole('button', { name: 'Back' }).click();

  await page.getByRole('button', { name: 'Remove Bern test loop' }).click();
  await expect(imported).toHaveCount(0);
});

test('a GPX file outside Switzerland is refused with an explanation', async ({ page }) => {
  await page.goto('/');
  const paris = Buffer.from(
    '<gpx><trk><trkpt lat="48.85" lon="2.35"/><trkpt lat="48.86" lon="2.36"/></trk></gpx>',
  );
  await page
    .getByLabel('Import GPX…')
    .setInputFiles({ name: 'paris.gpx', mimeType: 'application/gpx+xml', buffer: paris });
  await expect(page.getByTestId('import-message')).toHaveText(/outside Switzerland/);
});

test('settings are kept between visits', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your weight').fill('68');
  await page.getByLabel('Trainer difficulty in percent').fill('80');
  await page.reload();
  await expect(page.getByLabel('Your weight')).toHaveValue('68');
  await expect(page.getByText('Trainer difficulty: 80 %')).toBeVisible();
});

test('the 3D view is remembered, and the ride goes on when it cannot load', async ({ page }) => {
  await isolateFromNetwork(page);
  const open = async () => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Use simulated trainer' }).click();
    await page.getByRole('radio', { name: /Furkapass/ }).check();
    await page.getByRole('button', { name: /^Ride / }).click();
  };
  await open();
  await expect(page.getByTestId('map')).toBeVisible();
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await open();
  await expect(page.getByTestId('view-3d')).toBeVisible();
  // Without a graphics card, as in CI, the 3D view takes several seconds to start.
  await expect(page.getByText(/^The 3D view (could not be loaded|cannot be shown)/)).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole('button', { name: 'Start' }).click();
  await expect
    .poll(async () => Number(await page.getByTestId('hud-distance').textContent()), {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
});
