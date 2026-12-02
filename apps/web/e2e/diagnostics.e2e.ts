import { expect, type Page, test } from '@playwright/test';
import { isolateFromNetwork } from './fixtures.ts';

const power = (page: Page) => async () => Number(await page.getByTestId('power').textContent());

test.beforeEach(async ({ page }) => {
  await isolateFromNetwork(page);
});

test('the simulated trainer shows power and responds to gradient and ERG', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Trainer diagnostics' }).click();
  await expect(page.getByRole('heading', { name: 'Trainer diagnostics' })).toBeVisible();
  await expect(page.getByTestId('power')).toHaveText('–');

  await page.getByRole('button', { name: 'Use simulated trainer' }).click();
  await expect(page.getByTestId('trainer-name')).toHaveText('Simulated trainer');
  await expect(page.getByTestId('connection')).toHaveText('connected');
  await expect(page.getByTestId('capabilities')).toContainText('Gradient simulation: yes');
  await expect(page.getByTestId('capabilities')).toContainText('ERG mode: yes');

  // The simulated rider holds about 180 W on the flat and adds 15 W per percent of gradient.
  await expect.poll(power(page), { timeout: 10_000 }).toBeGreaterThan(175);

  await page.getByLabel('Gradient in percent').fill('5');
  await expect.poll(power(page), { timeout: 10_000 }).toBeGreaterThan(250);
  await expect(page.getByText('Mode: gradient simulation')).toBeVisible();

  await page.getByLabel('Target power in watts').fill('300');
  await expect(page.getByText('Mode: ERG')).toBeVisible();
  await expect.poll(power(page), { timeout: 10_000 }).toBeGreaterThan(295);
  await expect.poll(power(page)).toBeLessThan(305);

  // The connection is shared with the home screen.
  await page.getByRole('link', { name: '← Back' }).click();
  await expect(page.getByTestId('trainer-name')).toHaveText('Simulated trainer');
  await page.getByRole('link', { name: 'Trainer diagnostics' }).click();

  await page.getByRole('button', { name: 'Disconnect' }).first().click();
  await expect(page.getByTestId('power')).toHaveText('–');
  await expect(page.getByRole('button', { name: 'Use simulated trainer' })).toBeVisible();
  await expect(page.getByTestId('log')).toContainText('Disconnected');
});

test('controls are disabled until a trainer is connected', async ({ page }) => {
  await page.goto('/#/diagnostics');
  await expect(page.getByLabel('Gradient in percent')).toBeDisabled();
  await expect(page.getByLabel('Target power in watts')).toBeDisabled();
});

test('a browser without Web Bluetooth gets an explanation and can still simulate', async ({
  page,
}) => {
  await page.addInitScript(() => {
    // @ts-expect-error removing the API to imitate Safari and Firefox
    delete Navigator.prototype.bluetooth;
  });
  await page.goto('/');
  await expect(page.getByText('This browser cannot connect to Bluetooth devices')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect trainer' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Use simulated trainer' })).toBeEnabled();
});
