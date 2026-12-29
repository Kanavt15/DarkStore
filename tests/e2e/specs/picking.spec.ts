import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { add, expectSoundPage, fillLogin, pay, placeOrder, startShopping } from './helpers';

const status = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const orderId = (page: Page) => page.url().split('/').at(-1)!;

test('an order is picked, packed and delivered while the customer watches', async ({
  page,
  browser,
}, info) => {
  // Waits through a whole delivery and a refund.
  test.slow();
  // The picker is already waiting when the order comes in.
  const picker = await (await browser.newContext()).newPage();
  await picker.goto('/login');
  await fillLogin(picker, `picker-${info.project.name}`);
  await expect(status(picker, 'Orders to pick')).toBeVisible();

  await startShopping(page, info, 'delivered');
  await add(page, 'Peanut butter');
  await add(page, 'Green tea bags');
  await page.getByRole('button', { name: 'One more Green tea bags' }).click();
  await expect(page.getByRole('link', { name: 'Cart (3)' })).toBeVisible();
  await placeOrder(page);
  await pay(page);
  await expect(page.getByText(/^Due by \d/)).toBeVisible();
  const shortId = orderId(page).slice(0, 8);

  // Neither page is reloaded from here on.
  await picker.getByRole('button', { name: new RegExp(`order ${shortId}$`) }).click();
  await expect(status(picker, `Order ${shortId}`)).toBeFocused();
  await expect(status(page, 'Being picked')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
  await expect(picker.getByText(/^Optimized route of \d+ m/)).toBeVisible();
  await expect(picker.getByRole('img', { name: /with your route/ })).toBeVisible();
  await expectSoundPage(picker);

  // One jar found. A double tap must not answer for the next item too.
  await picker.getByRole('button', { name: /Peanut butter/ }).click();
  await expect(picker.getByRole('heading', { level: 2, name: 'Peanut butter' })).toBeVisible();
  await picker.getByRole('button', { name: 'Got it' }).dblclick();
  await expect(picker.getByText('1 of 2 done')).toBeVisible();
  await expect(picker.getByRole('heading', { level: 2, name: 'Green tea bags' })).toBeVisible();

  // Said to be complete at first, then corrected: one of two is missing.
  await picker.getByRole('button', { name: 'Got all 2' }).click();
  await expect(picker.getByRole('heading', { name: 'Everything is checked' })).toBeVisible();
  await picker.getByRole('button', { name: /Green tea bags.*2 found/ }).click();
  await picker.getByRole('button', { name: 'Some are missing' }).click();
  await expectSoundPage(picker);
  await picker.getByRole('button', { name: 'Save 1 missing' }).click();
  await expect(picker.getByText(/The customer is refunded for the 1 missing/)).toBeVisible();
  await expectSoundPage(picker);
  await picker.getByRole('button', { name: 'Finish packing' }).click();
  await expect(status(picker, 'Orders to pick')).toBeFocused();

  await expect(page.getByText('1 not on the shelf')).toBeVisible();
  await expect(page.getByText(/^₹\d+ was refunded\.$/)).toBeVisible({ timeout: 10_000 });
  await expect(status(page, 'On its way')).toBeVisible();
  await expect(status(page, 'Delivered')).toBeVisible();
  await expectSoundPage(page);
  // Both really were live, and not just polling.
  await expect(picker.getByText('Live updates are off')).toHaveCount(0);
  await picker.context().close();
});

/** Lets a test cut the page's live connection, and counts how often the server accepted one. */
async function controlSocket(page: Page) {
  const control = {
    accepted: 0,
    /** New connections wait for this. */
    network: Promise.resolve(),
    drop: () => Promise.resolve(),
  };
  await page.routeWebSocket(/\/api\/socket/, async (route: WebSocketRoute) => {
    await control.network;
    const server = route.connectToServer();
    server.onMessage((message) => {
      // Socket.IO's "connected to the namespace" packet.
      if (String(message).startsWith('40')) control.accepted++;
      route.send(message);
    });
    control.drop = async () => {
      await server.close();
      await route.close();
    };
  });
  return control;
}

test('a page that lost its connection catches up when it is back', async ({ page }, info) => {
  const socket = await controlSocket(page);
  await startShopping(page, info, 'reconnects');
  await add(page, 'Peanut butter');
  await placeOrder(page);
  await pay(page);
  await expect.poll(() => socket.accepted).toBeGreaterThan(0);
  const otherTab = await page.context().newPage();
  await otherTab.goto(page.url());
  await expect(status(otherTab, 'Paid')).toBeVisible();
  // Fetches for the payment must not hide the outage. They are up to a second apart.
  await page.waitForTimeout(1_200);
  await page.waitForLoadState('networkidle');

  const before = socket.accepted;
  let restoreNetwork = () => {};
  socket.network = new Promise((resolve) => (restoreNetwork = resolve));
  await socket.drop();
  await otherTab.getByRole('button', { name: 'Cancel order' }).click();
  // Once the other tab knows, every message has been sent, and this page got none.
  await expect(status(otherTab, 'Refunded')).toBeVisible();
  await expect(status(page, 'Paid')).toBeVisible();

  restoreNetwork();
  await expect(status(page, 'Refunded')).toBeVisible();
  expect(socket.accepted).toBeGreaterThan(before);
});

test('the live connection comes back after the session behind it expired', async ({
  page,
  context,
}, info) => {
  const socket = await controlSocket(page);
  await startShopping(page, info, 'renews');
  await expect.poll(() => socket.accepted).toBe(1);

  await context.clearCookies({ name: 'ds_access' });
  await socket.drop();
  await expect.poll(() => socket.accepted, { timeout: 10_000 }).toBe(2);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
});
