import type { ManagerOverview } from '@darkstore/contracts';
import { QUIET_PICKER, QUIET_SHOPPERS } from '../people';
import { add, expectSoundPage, fillLogin, pay, placeOrder, signIn } from './helpers';
import { devices, expect, test, type Page } from './test';

// What waits in the store decides what these show, so they take turns.
test.describe.configure({ mode: 'serial' });

/** Buys one of each product and returns the order's short ID. */
async function buy(page: Page, who: string, ...products: string[]): Promise<string> {
  await page.goto('/login');
  await fillLogin(page, who);
  await expect(page).toHaveURL('/shop');
  for (const product of products) await add(page, product);
  await placeOrder(page);
  await pay(page);
  return page.url().split('/').at(-1)!.slice(0, 8);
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

test('small orders are picked in one walk while the manager watches', async ({
  page,
  openPage,
}) => {
  test.slow();
  const manager = page;
  await signIn(manager, 'Manager');
  await emptyTheStore(manager);
  const lane = (name: string) => manager.getByRole('region', { name: new RegExp(`^${name}`) });

  const picker = await openPage(devices['Pixel 7']);
  await picker.goto('/login');
  await fillLogin(picker, QUIET_PICKER);
  await expect(picker.getByText(/Nothing to pick right now/)).toBeVisible();

  const first = await buy(await openPage(), QUIET_SHOPPERS[0], 'Bananas', 'Honey');
  await expect(picker.getByRole('button', { name: `Pick order ${first}` })).toBeVisible();
  const second = await buy(await openPage(), QUIET_SHOPPERS[1], 'Bananas', 'Granola');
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
  await expect(
    picker.getByText(/^Planned again when an order left your trip\. \d+ m/),
  ).toBeVisible();
  await expectSoundPage(picker);
  // The bag is in their hands, so they are asked to empty it.
  await picker.getByRole('button', { name: 'All back on the shelves, bag 1' }).click();
  await expect(picker.getByText('Bag 1 was cancelled.')).toHaveCount(0);
  // One order is left, and its bag keeps the number that is on it.
  await expect(
    picker.getByRole('heading', { level: 1, name: `Order ${second}, bag 2` }),
  ).toBeFocused();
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
});

test('a shelf that held less than expected is counted', async ({ page, openPage }) => {
  test.slow();
  const manager = page;
  await signIn(manager, 'Manager');
  await emptyTheStore(manager);
  const picker = await openPage();
  await picker.goto('/login');
  await fillLogin(picker, QUIET_PICKER);
  const short = await buy(await openPage(), QUIET_SHOPPERS[2], 'Bananas', 'Honey');
  await picker.getByRole('button', { name: `Pick order ${short}` }).click();
  const items = picker.getByRole('region', { name: 'All items' }).getByRole('listitem');
  await items.filter({ hasText: 'Honey' }).getByRole('button').click();
  await picker.getByRole('button', { name: 'Not on the shelf' }).click();
  await picker.getByRole('button', { name: 'Got it' }).click();
  await picker.getByRole('button', { name: 'Finish packing' }).click();
  await buy(await openPage(), QUIET_SHOPPERS[3], 'Honey');

  await manager.getByRole('region', { name: 'To count' }).getByRole('link').click();
  await expect(manager).toHaveURL('/manage/stock?show=count');
  await expectSoundPage(manager);
  const inputs = manager.getByRole('spinbutton');
  const honey = manager.getByLabel(/^Honey/);
  const before = await inputs.count();
  await honey.press('Enter');
  // Without a number nothing is sent.
  await expect(honey).toBeFocused();

  // The other customer paid for a jar that turns out not to be there.
  await honey.fill('0');
  await honey.press('Enter');
  await expect(manager.getByRole('status').filter({ hasText: /^Saved: 0 of Honey/ })).toBeVisible();
  await expect(
    manager.getByText(/^Customers have ordered 1 more unit than there are/),
  ).toBeVisible();
  await expect(inputs).toHaveCount(before - 1);
  await manager.setViewportSize(devices['Pixel 7'].viewport);
  await expectSoundPage(manager);

  // Whatever other tests did not find is next, and is ready to be typed in.
  for (let left = before - 1; left > 0; left--) {
    await expect(inputs.locator(':scope:focus')).toHaveCount(1);
    await manager.keyboard.type('12');
    await manager.keyboard.press('Enter');
    await expect(inputs).toHaveCount(left - 1);
  }
  await expect(manager.getByText('No shelf has to be counted.')).toBeVisible();
  await expect(manager.getByRole('status').filter({ hasText: /^Saved/ })).toBeFocused();
  await expect(manager.getByRole('link', { name: 'To count 0' })).toBeVisible();
  await expectSoundPage(manager);
});
