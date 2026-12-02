import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { isolateFromNetwork } from './fixtures.ts';

const number = (page: Page, testId: string) => async () =>
  Number((await page.getByTestId(testId).textContent()) ?? Number.NaN);

test.beforeEach(async ({ page }) => {
  await isolateFromNetwork(page);
});

test('ride a starter workout in ERG on the flat road', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Use simulated trainer' }).click();
  await page.getByRole('radio', { name: /Sweet spot 3 × 10/ }).check();
  await page.getByRole('radio', { name: /Flat road/ }).check();
  await page.getByRole('button', { name: 'Ride Sweet spot 3 × 10 on the flat road' }).click();

  await expect(page.getByTestId('workout-part')).toHaveText('Warm-up');
  // FTP 200 W by default; the warm-up starts at 45 %.
  await expect(page.getByTestId('workout-target')).toHaveText('90');
  await page.getByRole('button', { name: 'Start' }).click();

  // The trainer holds the target, whatever the simulated rider would like to push.
  await expect.poll(number(page, 'hud-power'), { timeout: 10_000 }).toBeLessThan(100);
  await expect(page.getByTestId('hud-erg')).toHaveText('90');

  // Skip to the first interval: 90 % of FTP.
  await page.keyboard.press('n');
  await expect(page.getByTestId('workout-part')).toHaveText('Interval 1 of 3');
  await expect(page.getByTestId('workout-target')).toHaveText('180');
  await expect.poll(number(page, 'hud-power'), { timeout: 10_000 }).toBeGreaterThan(170);
  await expect(page.getByTestId('hud-erg')).toHaveText('180');
  await expect(page.getByTestId('workout-cue')).toHaveText(/Settle in/);

  // A little harder.
  await page.getByRole('button', { name: 'Harder' }).click();
  await page.keyboard.press('+');
  await expect(page.getByTestId('workout-bias')).toHaveText('102 %');
  await expect(page.getByTestId('workout-target')).toHaveText('184');

  // ERG off: the trainer follows the (flat) road again.
  await page.keyboard.press('e');
  await expect(page.getByRole('button', { name: 'ERG off' })).toBeVisible();
  await expect(page.getByTestId('hud-felt-grade')).toHaveText('0.0');

  await page.getByRole('button', { name: 'Finish' }).click();
  await page.getByRole('button', { name: 'Yes, finish ride' }).click();
  await expect(page.getByRole('heading', { name: 'Ride complete' })).toBeVisible();
  // No map, so no GPX; the FIT file has everything.
  await expect(page.getByRole('button', { name: 'Download GPX' })).toHaveCount(0);
  await expect(page.getByText(/kept in this browser/)).toBeVisible();
  const fit = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download FIT' }).click();
  expect((await fit).suggestedFilename()).toMatch(/sweet-spot-3-10-on-|sweet-spot-3-10\.fit$/);

  // The ride is listed on the home screen and can be downloaded again.
  await page.getByRole('button', { name: 'Done' }).click();
  const history = page.getByRole('list', { name: 'Recent rides' });
  await expect(history.getByText('Sweet spot 3 × 10')).toBeVisible();
  await page.reload();
  await expect(history.getByText('Sweet spot 3 × 10')).toBeVisible();
});

test('a ramp test estimates FTP and can set it', async ({ page }) => {
  // Fast-forwarding renders every tick, which is slow on shared CI machines.
  test.setTimeout(120_000);
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: 'Use simulated trainer' }).click();
  await page.getByRole('radio', { name: /FTP ramp test/ }).check();
  await page.getByRole('radio', { name: /Flat road/ }).check();
  await page.getByRole('button', { name: /^Ride FTP ramp test/ }).click();
  await page.getByRole('button', { name: 'Start' }).click();

  // Skip the warm-up, then a minute at 100 W, one at 120 W and a few seconds at 140 W.
  await page.keyboard.press('n');
  await expect(page.getByTestId('workout-target')).toHaveText('100');
  await page.clock.runFor(2 * 60_000 + 5_000);
  await expect(page.getByTestId('workout-target')).toHaveText('140');

  await page.getByRole('button', { name: 'Finish' }).click();
  await page.getByRole('button', { name: 'Yes, finish ride' }).click();
  // Best minute is about 120 W, so FTP is about 90 W.
  await expect.poll(number(page, 'test-ftp')).toBeGreaterThanOrEqual(88);
  await expect.poll(number(page, 'test-ftp')).toBeLessThanOrEqual(92);
  const ftp = await number(page, 'test-ftp')();
  await page.getByRole('button', { name: `Use ${ftp} W as my FTP` }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByLabel('Your FTP')).toHaveValue(String(ftp));
});

test('build a workout, edit it, export it and delete it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workout' }).click();
  await expect(page.getByRole('heading', { name: 'Workout builder' })).toBeVisible();

  await page.getByLabel('Name').fill('Tuesday threshold');
  await page.getByRole('button', { name: 'Add intervals' }).click();
  await page.getByLabel('Step 4 repeats').fill('3');
  await page.getByLabel('Step 4 on duration').fill('8:00');
  await page.getByLabel('Step 4 on power').fill('100');
  await page.getByLabel('Step 4 off duration').fill('4:00');
  // Move the intervals before the cool-down.
  await page.getByRole('button', { name: 'Move step 4 up' }).click();
  await page.getByRole('button', { name: 'Add a message to step 3' }).click();
  await page.getByLabel('Text').fill('Hold it steady');
  // 10 + 20 + 36 + 5 minutes.
  await expect(page.getByText(/^1:11:00 · load/)).toBeVisible();
  await page.getByRole('button', { name: 'Save workout' }).click();

  const mine = page.getByRole('radio', { name: /Tuesday threshold/ });
  await expect(mine).toBeChecked();
  await expect(page.getByText(/1:11:00 · load \d+ · mine/)).toBeVisible();

  // Survives a reload, and can be edited.
  await page.reload();
  await mine.check();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Step 3 on duration')).toHaveValue('8:00');
  await page.getByRole('button', { name: 'Cancel' }).click();

  const zwo = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export ZWO' }).click();
  const download = await zwo;
  expect(download.suggestedFilename()).toBe('tuesday-threshold.zwo');
  const text = await readFile(await download.path(), 'utf8');
  expect(text).toContain('<IntervalsT Repeat="3" OnDuration="480" OffDuration="240" OnPower="1"');
  expect(text).toContain('message="Hold it steady"');

  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Yes, delete “Tuesday threshold”' }).click();
  await expect(mine).toHaveCount(0);
});

test('a starter workout can be copied but not edited', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: /VO2 max 5 × 3/ }).check();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Copy and edit' }).click();
  await expect(page.getByLabel('Name')).toHaveValue('VO2 max 5 × 3 (copy)');
  await page.getByRole('button', { name: 'Save workout' }).click();
  await expect(page.getByRole('radio', { name: /VO2 max 5 × 3 \(copy\)/ })).toBeChecked();
});

test('import a ZWO file and see what was not understood', async ({ page }) => {
  await page.goto('/');
  const zwo = `<workout_file><name>Imported over-unders</name><workout>
    <Warmup Duration="300" PowerLow="0.4" PowerHigh="0.7"/>
    <IntervalsT Repeat="4" OnDuration="120" OffDuration="60" OnPower="1.05" OffPower="0.95"/>
    <SteadyState Duration="60" Power="0.5" CadenceLow="80"/>
  </workout></workout_file>`;
  await page.getByLabel('Import ZWO…').setInputFiles({
    name: 'over-unders.zwo',
    mimeType: 'application/xml',
    buffer: Buffer.from(zwo),
  });
  const message = page.getByTestId('zwo-message');
  await expect(message).toContainText('Imported “Imported over-unders”.');
  await expect(message).toContainText('Ignored attribute CadenceLow on <SteadyState>');
  await expect(page.getByRole('radio', { name: /Imported over-unders/ })).toBeChecked();

  await page.getByLabel('Import ZWO…').setInputFiles({
    name: 'route.zwo',
    mimeType: 'application/xml',
    buffer: Buffer.from('<gpx></gpx>'),
  });
  await expect(message).toHaveText(/Not a Zwift workout file/);
});
