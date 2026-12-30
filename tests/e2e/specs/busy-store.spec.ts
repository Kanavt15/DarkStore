import { devices, expect, test } from '@playwright/test';
import { expectSoundPage, signIn } from './helpers';

// Restocking fills every shelf, so these run one after another, after all other tests.
test.describe.configure({ mode: 'serial' });

test('a manager restocks from the forecast', async ({ page }) => {
  await signIn(page, 'Manager');
  await page.getByRole('link', { name: 'Restock', exact: true }).click();
  await expect(
    page.getByText(/^About [\d,]+ units should sell in the next 24 hours/),
  ).toBeVisible();
  await expect(page.getByText(/Some of those sales are made up/)).toBeVisible();
  await expectSoundPage(page);

  const hours = page.getByRole('table').first().getByRole('row');
  await page.getByText('These hours as a table').click();
  await expect(hours).toHaveCount(1 + 24);
  await page.getByText('These hours as a table').click();

  // With the keyboard: the row goes away and the focus moves on to the next one.
  const suggestions = page.getByRole('region', { name: 'What to bring in' });
  const adds = suggestions.getByRole('button', { name: /^Add \d+ units of/ });
  const [first, second] = [
    (await adds.nth(0).getAttribute('aria-label'))!,
    (await adds.nth(1).getAttribute('aria-label'))!,
  ];
  const products = await adds.count();
  await adds.first().focus();
  await page.keyboard.press('Enter');
  const units = /\d+/.exec(first)![0];
  await expect(suggestions.getByRole('status')).toHaveText(`Added ${units} units of 1 product.`);
  await expect(adds).toHaveCount(products - 1);
  await expect(page.getByRole('button', { name: second })).toBeFocused();

  // The delivery arrives but its answer is lost. Trying again must not add it twice.
  const sent: string[] = [];
  await page.route('**/api/manager/deliveries/*', async (route) => {
    sent.push(route.request().url());
    await route.fetch();
    await route.abort();
  });
  await page.keyboard.press('Enter');
  await expect(suggestions.getByRole('alert')).toContainText('The delivery was not added');
  await expect(suggestions.getByRole('button', { name: 'Try again' })).toBeFocused();
  await expectSoundPage(page);
  await page.unroute('**/api/manager/deliveries/*');
  const again = page.waitForRequest((request) => request.method() === 'PUT');
  await page.keyboard.press('Enter');
  expect((await again).url()).toBe(sent[0]);
  await expect(suggestions.getByRole('alert')).toBeHidden();
  await expect(adds.nth(0)).toBeFocused();

  await page.setViewportSize(devices['Pixel 7'].viewport);
  await expectSoundPage(page);
  await suggestions.getByRole('button', { name: /^Add all/ }).click();
  await expect(
    suggestions.getByText('The shelves hold enough for the next 24 hours.'),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What to bring in' })).toBeFocused();
  await expectSoundPage(page);

  await page.getByRole('link', { name: 'Store', exact: true }).click();
  await expect(page.getByText('Every product is above its alert level.')).toBeVisible();
});

test('a rush hour brings in orders that are picked without anybody doing anything', async ({
  page,
}) => {
  test.slow();
  await signIn(page, 'Manager');
  const rush = page.getByRole('region', { name: 'Rush hour demo' });
  await expect(rush).toContainText('Sends in 40 simulated orders over 2 minutes.');
  await rush.getByRole('button', { name: 'Simulate rush hour' }).focus();
  await page.keyboard.press('Enter');
  const stop = rush.getByRole('button', { name: 'Stop the rush' });
  await expect(stop).toBeFocused();
  await expect(rush).toContainText(/\d+ of 40 simulated orders are in/);

  // All of this arrives live.
  const pickers = page.getByRole('list', { name: 'Pickers' });
  await expect(pickers).toContainText('(simulated)');
  const board = page.getByRole('region', { name: 'Open orders' });
  await expect(board.getByRole('link', { name: /simulated/i }).first()).toBeVisible();
  // They walk at a person's pace, and the far end of the store is half a minute away.
  await expect(pickers).toContainText(/[1-9]\d* of \d+ checked/, { timeout: 45_000 });
  await expectSoundPage(page);

  await stop.click();
  await expect(rush.getByRole('button', { name: 'Simulate rush hour' })).toBeVisible();
  await expect(page.getByText('Live updates are off')).toHaveCount(0);
});
