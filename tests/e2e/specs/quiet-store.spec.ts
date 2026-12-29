import { devices, expect, test, type Browser, type Page } from '@playwright/test';
import type { ManagerOverview } from '@darkstore/contracts';
import { QUIET_PICKER, QUIET_SHOPPERS } from '../people';
import { add, expectSoundPage, fillLogin, pay, placeOrder, signIn } from './helpers';

/** Buys one of each product and returns the order's short ID. */
async function buy(browser: Browser, who: string, ...products: string[]): Promise<string> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  await fillLogin(page, who);
  await expect(page).toHaveURL('/shop');
  for (const product of products) await add(page, product);
  await placeOrder(page);
  await pay(page);
  const id = page.url().split('/').at(-1)!.slice(0, 8);
  await page.context().close();
  return id;
}

/** Orders left over from other tests would join the trip. */
async function emptyTheStore(page: Page) {
  const { orders } = (await (
    await page.request.get('/api/manager/overview')
  ).json()) as ManagerOverview;
  for (const { id, status } of orders) {
    if (status === 'PAID') await page.request.post(`/api/orders/${id}/cancel`);
  }
}

test('small orders are picked in one walk while the manager watches', async ({ page, browser }) => {
  test.slow();
  const manager = page;
  await signIn(manager, 'Manager');
  await emptyTheStore(manager);
  const lane = (name: string) => manager.getByRole('region', { name: new RegExp(`^${name}`) });

  const picker = await (await browser.newContext(devices['Pixel 7'])).newPage();
  await picker.goto('/login');
  await fillLogin(picker, QUIET_PICKER);
  await expect(picker.getByText(/Nothing to pick right now/)).toBeVisible();

  const first = await buy(browser, QUIET_SHOPPERS[0], 'Bananas', 'Honey');
  await expect(picker.getByRole('button', { name: `Pick order ${first}` })).toBeVisible();
  const second = await buy(browser, QUIET_SHOPPERS[1], 'Bananas', 'Granola');
  await expect(lane('Waiting for a picker').getByRole('link')).toHaveCount(2);

  // No page is reloaded from here on.
  await expect(picker.getByRole('heading', { name: '2 small orders, one walk' })).toBeVisible();
  await expectSoundPage(picker);
  await picker.getByRole('button', { name: 'Pick all 2 together' }).click();
  await expect(picker.getByRole('heading', { level: 1, name: '2 orders, 2 bags' })).toBeFocused();
  await expectSoundPage(picker);
  // Both orders want bananas, so those are next to each other in the walk.
  const items = picker.getByRole('region', { name: 'All items' }).getByRole('listitem');
  await expect(items).toHaveCount(4);
  const names = await items.allTextContents();
  const bananas = names.flatMap((text, index) => (text.includes('Bananas') ? [index] : []));
  expect(bananas[1]! - bananas[0]!).toBe(1);

  const pickers = manager.getByRole('list', { name: 'Pickers' });
  await expect(pickers).toContainText('0 of 4 checked, 2 orders');
  await expect(lane('Being picked').getByRole('link')).toHaveCount(2);
  await expect(lane('Waiting for a picker').getByRole('link')).toHaveCount(0);
  const nextShelf = await pickers.getByText(/^Next shelf/).textContent();

  // The first item belongs to the first order, whichever shelf that is.
  await items.filter({ hasText: 'Honey' }).getByRole('button').click();
  await expect(picker.getByText(/put in/)).toContainText('bag 1');
  await picker.getByRole('button', { name: 'Got it' }).click();
  await expect(pickers).toContainText('1 of 4 checked');
  expect(nextShelf).toMatch(/[A-J]-\d\d$/);

  // The manager calls that order off. The question comes first, and can be declined.
  await manager.getByRole('link', { name: new RegExp(first) }).click();
  await expect(manager.getByRole('heading', { level: 1, name: `Order ${first}` })).toBeVisible();
  await manager.getByRole('button', { name: 'Cancel order' }).click();
  await expect(manager.getByRole('button', { name: 'Keep the order' })).toBeFocused();
  await expectSoundPage(manager);
  await manager.getByRole('button', { name: 'Keep the order' }).click();
  await manager.getByRole('button', { name: 'Cancel order' }).click();
  await manager.getByRole('button', { name: 'Cancel and refund' }).click();
  await expect(manager.getByText(/^₹\d+ (is on its way back|was refunded)/)).toBeVisible();
  await expect(manager.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);

  await expect(picker.getByText('Bag 1 was cancelled.')).toBeVisible();
  await expect(items).toHaveCount(2);
  await expectSoundPage(picker);
  for (const done of ['1 of 2 done', '2 of 2 done']) {
    await picker.getByRole('button', { name: 'Got it' }).click();
    await expect(picker.getByText(done)).toBeVisible();
  }
  await expect(picker.getByRole('heading', { name: 'Pack bag 2' })).toBeVisible();
  await manager.getByRole('link', { name: 'Back to the store' }).click();
  await expect(pickers).toContainText('Packing');
  await picker.getByRole('button', { name: 'Finish bag 2' }).click();
  await expect(picker.getByRole('heading', { level: 1, name: 'Orders to pick' })).toBeFocused();

  await expect(manager.getByText(/Nobody is picking/)).toBeVisible();
  await expect(manager.getByRole('heading', { name: 'Walking' })).toBeVisible();
  await expect(manager.getByRole('link', { name: new RegExp(second) })).toBeVisible();
  await expectSoundPage(manager);
  // Everything above arrived live, and not by polling.
  await expect(manager.getByText('Live updates are off')).toHaveCount(0);
  await picker.context().close();
});
