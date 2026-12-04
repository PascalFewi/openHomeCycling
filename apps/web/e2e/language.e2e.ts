import { expect, test } from '@playwright/test';
import { isolateFromNetwork } from './fixtures.ts';

test.beforeEach(async ({ page }) => {
  await isolateFromNetwork(page);
});

test.describe('in a German browser', () => {
  test.use({ locale: 'de-CH' });

  test('the app is in German, also during and after a ride', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.getByText('Zu Hause auf echten Schweizer Strassen fahren.')).toBeVisible();
    await page.getByRole('button', { name: 'Simulierten Trainer nutzen' }).click();
    await expect(page.getByTestId('trainer-name')).toHaveText('Simulierter Trainer');
    await page.getByRole('radio', { name: /Furkapass ab Gletsch/ }).check();
    await page.getByRole('button', { name: 'Losfahren: Furkapass ab Gletsch' }).click();

    await expect(page.getByRole('heading', { name: 'Furkapass ab Gletsch' })).toBeVisible();
    await expect(page.getByTestId('ride-status')).toHaveText('Bereit');
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByTestId('hud-time')).not.toHaveText('0:00', { timeout: 10_000 });
    await page.getByRole('button', { name: 'Beenden' }).click();
    await page.getByRole('button', { name: 'Ja, Fahrt beenden' }).click();
    await expect(page.getByRole('heading', { name: 'Fahrt beendet' })).toBeVisible();
  });

  test('a file that cannot be read is explained in German', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('GPX importieren…').setInputFiles({
      name: 'notes.gpx',
      mimeType: 'application/gpx+xml',
      buffer: Buffer.from('hello'),
    });
    await expect(page.getByTestId('import-message')).toHaveText('Das ist keine GPX-Datei');
  });
});

test('another language can be chosen and is remembered', async ({ page }) => {
  await page.goto('/');
  const language = page.getByLabel('Language');
  await expect(language).toHaveValue('en');
  for (const [code, heading] of [
    ['fr', '3. Parcours'],
    ['it', '3. Percorso'],
    ['de', '3. Strecke'],
    ['fr', '3. Parcours'],
  ] as const) {
    await page.getByTestId('language').selectOption(code);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  }
  await page.reload();
  await expect(page.getByRole('heading', { name: '3. Parcours' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
});

test('the longer texts fit on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  for (const code of ['en', 'de', 'fr', 'it']) {
    await page.getByTestId('language').selectOption(code);
    await expect(page.locator('html')).toHaveAttribute('lang', code);
    const tooWide = () =>
      page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await expect.poll(tooWide, { message: code }).toBeLessThanOrEqual(0);
  }
});

test('imperial units', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your weight').fill('80');
  await page.getByRole('radio', { name: /^Imperial/ }).check();
  await expect(page.getByLabel('Your weight')).toHaveValue('176.4');
  await page.getByLabel('Your weight').fill('165');
  await page.getByLabel('Your FTP').click();
  await expect(page.getByLabel('Your weight')).toHaveValue('165');
  // 10.4 km and 671 m.
  await expect(page.getByText('6.5 mi · 2201 ft climbing')).toBeVisible();

  await page.getByRole('button', { name: 'Use simulated trainer' }).click();
  await page.getByRole('radio', { name: /Furkapass/ }).check();
  await page.getByRole('button', { name: /^Ride / }).click();
  await expect(page.getByText('mph')).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Your weight')).toHaveValue('165');
  await page.getByRole('radio', { name: /^Metric/ }).check();
  await expect(page.getByLabel('Your weight')).toHaveValue('74.84');
});
