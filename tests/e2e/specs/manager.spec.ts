import { expect, test, type Page } from './test';
import { expectSoundPage, signIn } from './helpers';

const map = (page: Page) => page.getByRole('region', { name: 'Store map' });
const flatPlan = (page: Page) => map(page).locator('svg');
const model = (page: Page) => map(page).locator('canvas');

test('a manager can find a low shelf on the map with the keyboard', async ({ page }) => {
  await signIn(page, 'Manager');
  const first = page.getByRole('button', { name: /^Show shelf/ }).first();
  // Other tests buy things meanwhile, so the list may move.
  const name = (await first.getAttribute('aria-label'))!;
  const code = /[A-J]-\d\d/.exec(name)![0];
  const shelf = page.getByRole('button', { name }).first();

  await shelf.focus();
  await page.keyboard.press('Enter');
  await expect(shelf).toHaveAttribute('aria-pressed', 'true');
  await expect(map(page).getByText(code, { exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(shelf).toHaveAttribute('aria-pressed', 'false');
  await expect(map(page).getByText(code, { exact: true })).toBeHidden();
});

test('the map can be turned, and swapped for a flat plan', async ({ page }) => {
  await signIn(page, 'Manager');
  await expect(model(page)).toBeVisible();
  await expect(map(page).getByText('Packing', { exact: true })).toBeVisible();
  await expect(map(page).getByText(/positions are simulated/)).toBeVisible();
  await expectSoundPage(page);

  const label = map(page).getByText('A', { exact: true });
  const before = await label.boundingBox();
  await page.getByRole('button', { name: 'Turn right' }).click();
  await expect.poll(async () => (await label.boundingBox())!.x).not.toBeCloseTo(before!.x, 0);

  await page.getByRole('button', { name: 'Flat plan' }).click();
  await expect(flatPlan(page)).toBeVisible();
  await expect(model(page)).toHaveCount(0);
  await expectSoundPage(page);
  await page.getByRole('button', { name: '3D view' }).click();
  await expect(model(page)).toBeVisible();
});

test('a browser that cannot draw in 3D shows the flat plan', async ({ page }) => {
  await page.addInitScript(() => {
    const canvas = HTMLCanvasElement.prototype as { getContext: unknown };
    canvas.getContext = () => null;
  });
  await signIn(page, 'Manager');
  await expect(flatPlan(page)).toBeVisible();
  await expect(map(page).getByText(/3D view does not work/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Turn left' })).toHaveCount(0);
  await expectSoundPage(page);
});

test('the flat plan takes over when the graphics card gives up', async ({ page }) => {
  await signIn(page, 'Manager');
  await expect(model(page)).toBeVisible();
  await expect(map(page).getByText('Packing', { exact: true })).toBeVisible();
  await model(page).evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext(),
  );
  await expect(flatPlan(page)).toBeVisible();
});

test('stock can be searched and narrowed to what is running low', async ({ page }) => {
  await signIn(page, 'Manager');
  await page.getByRole('link', { name: 'Stock', exact: true }).click();
  const rows = page.getByRole('table').getByRole('row');
  await expect(rows).toHaveCount(201);
  await expectSoundPage(page);

  const search = page.getByLabel('Find a product or shelf');
  await search.fill('salted peanuts');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('E-04');
  await expect(rows.nth(1)).toContainText('running low');
  await search.fill('zzz');
  await expect(page.getByText(/Nothing matches/)).toBeVisible();
  await search.fill('');

  await page.getByRole('link', { name: /^Running low/ }).click();
  await expect(page).toHaveURL('/manage/stock?show=low');
  const low = await rows.count();
  expect(low).toBeGreaterThan(10);
  expect(low).toBeLessThan(40);
  await expect(page.getByText('running low', { exact: true })).toHaveCount(low - 1);
});

test('an order that does not exist gets a clear answer', async ({ page }) => {
  await signIn(page, 'Manager');
  await page.goto('/manage/orders/00000000-0000-4000-8000-000000000000');
  await expect(
    page.getByRole('heading', { name: 'There is no such order in your store' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Back to the store' }).click();
  await expect(page).toHaveURL('/manage');
});

test('a failed load can be retried', async ({ page }) => {
  // Down until the button is pressed. Live updates also load the page again, and would
  // otherwise take the button away first.
  await page.route('**/api/manager/overview', async (route) => {
    const isPressed = await page.evaluate(() => 'pressed' in document.documentElement.dataset);
    await (isPressed ? route.continue() : route.fulfill({ status: 503, body: 'unavailable' }));
  });
  await signIn(page, 'Manager');
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() =>
    document.addEventListener('click', () => (document.documentElement.dataset.pressed = ''), {
      capture: true,
      once: true,
    }),
  );
  await retry.click();
  await expect(page.getByRole('heading', { name: 'Running low' })).toBeVisible();
});
