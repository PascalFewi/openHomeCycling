import { type Browser, expect, type Page, test } from '@playwright/test';
import { isolateFromNetwork } from './fixtures.ts';

/**
 * The milestone's acceptance path, against the real server with an empty database: the first
 * account becomes the admin, invites a second rider, and they share a public workout. The
 * steps build on each other, so they run in order.
 */
test.describe.configure({ mode: 'serial' });

let inviteLink = '';

/** A page that fails the test on any console error, including content-security-policy ones. */
async function openPage(browser: Browser): Promise<{ page: Page; errors: string[] }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (m) => {
    // A 401 from /me before signing in is expected and harmless. So is a 404 for the road
    // dataset: this build has none, and the app then offers no free riding.
    if (m.type() !== 'error' || m.text().includes('401')) return;
    if (m.text().includes('404') && m.location().url.includes('/roads/')) return;
    errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await isolateFromNetwork(page);
  return { page, errors };
}

const zwo = `<workout_file><name>Brought from the browser</name><workout>
  <SteadyState Duration="600" Power="0.6"/>
</workout></workout_file>`;

test('the first account becomes the admin and keeps what was made before signing in', async ({
  browser,
}) => {
  const { page, errors } = await openPage(browser);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible();
  await expect(page.getByText(/The first one becomes the admin/)).toBeVisible();

  // Signed out, everything works in the browser as on GitHub Pages.
  await page.getByLabel('Import ZWO…').setInputFiles({
    name: 'from-browser.zwo',
    mimeType: 'application/xml',
    buffer: Buffer.from(zwo),
  });
  await expect(page.getByRole('radio', { name: /Brought from the browser/ })).toBeChecked();

  await page.getByLabel('Username').fill('anna');
  await page.getByLabel('Password').fill('anna-long-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByTestId('signed-in-as')).toHaveText('anna');
  await expect(page.getByText('(admin)')).toBeVisible();

  // The account is empty, so the browser's workout is offered for copying.
  await expect(page.getByRole('radio', { name: /Brought from the browser/ })).toHaveCount(0);
  await expect(page.getByText(/This browser has 1 workout and 0 rides/)).toBeVisible();
  await page.getByRole('button', { name: 'Copy them to my account' }).click();
  await expect(page.getByText('Copied 1 item to your account.')).toBeVisible();
  await expect(page.getByRole('radio', { name: /Brought from the browser/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the admin shares a workout publicly and invites a second rider', async ({ browser }) => {
  const { page, errors } = await openPage(browser);
  await page.goto('/');
  await page.getByLabel('Username').fill('anna');
  await page.getByLabel('Password').fill('anna-long-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('signed-in-as')).toHaveText('anna');
  // Already offered once in another browser? No: the offer is per browser, and this one is empty.
  await expect(page.getByText(/This browser has/)).toHaveCount(0);

  await page.getByRole('button', { name: 'New workout' }).click();
  await page.getByLabel('Name').fill('Anna’s over-unders');
  await page.getByLabel('Tags, separated by commas').fill('threshold, club');
  await page.getByRole('radio', { name: 'Everyone on this server, listed in the library' }).check();
  await page.getByRole('button', { name: 'Save workout' }).click();
  await expect(page.getByRole('radio', { name: /Anna’s over-unders/ })).toBeChecked();
  await expect(page.getByText(/· mine · public/)).toBeVisible();

  await page.getByRole('link', { name: 'Account' }).click();
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Create an invite link' }).click();
  inviteLink = await page.getByLabel('Invite link', { exact: true }).inputValue();
  expect(inviteLink).toMatch(/#\/invite\/[\w-]{43}$/);
  expect(errors).toEqual([]);
});

test('the invited rider joins, saves the workout with ❤ and rides it', async ({ browser }) => {
  const { page, errors } = await openPage(browser);
  await page.goto(inviteLink);
  await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible();
  await page.getByLabel('Username').fill('bert');
  await page.getByLabel('Password').fill('bert-long-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByTestId('signed-in-as')).toHaveText('bert');
  await expect(page.getByText('(admin)')).toHaveCount(0);

  await page.getByRole('link', { name: 'Find workouts in the library' }).click();
  await expect(page.getByTestId('library-count')).toHaveText('1 workout');
  await page.getByRole('searchbox', { name: 'Search' }).fill('club');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const card = page.getByRole('listitem').filter({ hasText: 'Anna’s over-unders' });
  await expect(card.getByText(/by anna/)).toBeVisible();
  await card.getByRole('button', { name: /^Save Anna’s over-unders, 0 saves/ }).click();
  await expect(card.getByRole('button', { name: /^Saved .*, 1 save$/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.getByRole('button', { name: 'Back to riding' }).click();
  await expect(page.getByRole('radio', { name: /Anna’s over-unders.*❤ by anna/ })).toBeVisible();
  await page.getByRole('radio', { name: /Anna’s over-unders/ }).check();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);

  // Settings follow the account.
  await page.getByLabel('Your FTP').fill('250');

  await page.getByRole('button', { name: 'Use simulated trainer' }).click();
  await page.getByRole('radio', { name: /Flat road/ }).check();
  await page.getByRole('button', { name: 'Ride Anna’s over-unders on the flat road' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByTestId('hud-time')).not.toHaveText('0:00', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Finish' }).click();
  await page.getByRole('button', { name: 'Yes, finish ride' }).click();
  await expect(page.getByText(/kept in your account/)).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(
    page
      .getByRole('list', { name: 'Recent rides' })
      .getByText('Anna’s over-unders', { exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test('everything is on the server: another browser sees the same account', async ({ browser }) => {
  const { page, errors } = await openPage(browser);
  await page.goto('/');
  await page.getByLabel('Username').fill('bert');
  await page.getByLabel('Password').fill('bert-long-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('signed-in-as')).toHaveText('bert');
  await expect(page.getByLabel('Your FTP')).toHaveValue('250');
  await expect(page.getByRole('radio', { name: /Anna’s over-unders.*❤ by anna/ })).toBeVisible();
  const rides = page.getByRole('list', { name: 'Recent rides' });
  await expect(rides.getByText('Anna’s over-unders', { exact: true })).toBeVisible();
  const fit = page.waitForEvent('download');
  await rides.getByRole('button', { name: 'FIT' }).click();
  expect((await fit).suggestedFilename()).toMatch(/\.fit$/);

  // Signed out, the app is back to this (empty) browser.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent rides' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the admin sees the ❤ and manages the accounts', async ({ browser }) => {
  const { page, errors } = await openPage(browser);
  await page.goto('/#/library');
  await page.getByLabel('Username').fill('anna');
  await page.getByLabel('Password').fill('anna-long-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  // The address asked for the library, so it opens once signed in.
  await expect(page.getByRole('heading', { name: 'Workout library' })).toBeVisible();
  await expect(page.getByText('Yours · ❤ 1')).toBeVisible();

  await page.goto('/#/account');
  const accounts = page.getByRole('list', { name: 'Accounts' });
  await expect(accounts.getByText('bert')).toBeVisible();
  await page.getByRole('radio', { name: 'Anyone who can reach this server' }).check();
  await expect(page.getByRole('radio', { name: 'Anyone who can reach this server' })).toBeChecked();
  await page.getByRole('radio', { name: 'Only people with an invite link' }).check();
  expect(errors).toEqual([]);
});
