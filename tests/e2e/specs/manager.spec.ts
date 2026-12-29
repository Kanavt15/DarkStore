import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test('a manager can find a low shelf on the plan with the keyboard', async ({ page }) => {
  await signIn(page, 'Manager');
  const shelves = page.getByRole('button', { name: /^Show shelf/ });
  await expect(shelves).toHaveCount(12);

  await shelves.first().focus();
  await page.keyboard.press('Enter');
  await expect(shelves.first()).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Enter');
  await expect(shelves.first()).toHaveAttribute('aria-pressed', 'false');
});

test('a failed load can be retried', async ({ page }) => {
  await page.route('**/api/manager/overview', (route) =>
    route.fulfill({ status: 503, body: 'unavailable' }),
  );
  await signIn(page, 'Manager');
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible({ timeout: 15_000 });

  await page.unroute('**/api/manager/overview');
  await retry.click();
  await expect(page.getByRole('heading', { name: 'Running low' })).toBeVisible();
});
