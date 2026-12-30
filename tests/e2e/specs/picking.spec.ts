import { expect, test, type Page, type WebSocketRoute } from './test';
import { add, expectSoundPage, fillLogin, pay, placeOrder, startShopping } from './helpers';

const status = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const orderId = (page: Page) => page.url().split('/').at(-1)!;

/** A picker at work, in a browser of their own. */
async function goToWork(picker: Page, who: string) {
  await picker.goto('/login');
  await fillLogin(picker, who);
  await expect(status(picker, 'Orders to pick')).toBeVisible();
}

test('an order is picked, packed and delivered while the customer watches', async ({
  page,
  openPage,
}, info) => {
  // Waits through a whole delivery and a refund.
  test.slow();
  // The picker is already waiting when the order comes in.
  const picker = await openPage();
  await goToWork(picker, `picker-${info.project.name}`);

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
});

test('an order that one picker hands back is finished by another', async ({
  page,
  openPage,
}, info) => {
  test.slow();
  const picker = await openPage();
  await goToWork(picker, `starts-${info.project.name}`);
  await startShopping(page, info, 'waits');
  await add(page, 'Peanut butter');
  await add(page, 'Green tea bags');
  await placeOrder(page);
  await pay(page);
  const shortId = orderId(page).slice(0, 8);
  const take = (who: Page) =>
    who.getByRole('button', { name: new RegExp(`order ${shortId}$`) }).click();

  await take(picker);
  await picker.getByRole('button', { name: 'Got it' }).click();
  await expect(picker.getByText('1 of 2 done')).toBeVisible();
  // The question comes first, and can be declined.
  const handBack = picker.getByRole('button', { name: `Hand back order ${shortId}` });
  await handBack.click();
  await expect(picker.getByRole('button', { name: 'Keep picking' })).toBeFocused();
  await expect(picker.getByText(/Bring the bag to the packing station first/)).toBeVisible();
  // Above the buttons that phones keep at the bottom of the screen.
  await picker.getByRole('button', { name: 'Keep picking' }).click({ trial: true });
  const [keep, bar] = await Promise.all(
    ['Keep picking', 'Got it'].map((name) => picker.getByRole('button', { name }).boundingBox()),
  );
  if (info.project.name === 'phone') expect(keep!.y + keep!.height).toBeLessThan(bar!.y);
  await expectSoundPage(picker);
  await picker.keyboard.press('Enter');
  await expect(handBack).toBeFocused();
  await picker.keyboard.press('Enter');
  await picker.getByRole('button', { name: 'Hand it back' }).click();
  await expect(status(picker, 'Orders to pick')).toBeFocused();
  const row = picker.getByRole('listitem').filter({ hasText: `order ${shortId}` });
  await expect(row).toContainText('1 item already in its bag at the packing station');
  await expectSoundPage(picker);
  await expect(status(page, 'Paid')).toBeVisible();
  await expect(page.getByText('Waiting for another picker')).toBeVisible();

  const colleague = await openPage();
  await goToWork(colleague, `finishes-${info.project.name}`);
  await take(colleague);
  await expect(colleague.getByText(/started before.*with 1 item in it/)).toBeVisible();
  await expect(colleague.getByText('1 of 2 done')).toBeVisible();
  await expectSoundPage(colleague);
  await colleague.getByRole('button', { name: 'Got it' }).click();
  await colleague.getByRole('button', { name: 'Finish packing' }).click();
  await expect(status(colleague, 'Orders to pick')).toBeFocused();
  await expect(status(page, 'Delivered')).toBeVisible({ timeout: 15_000 });
});

test('what was picked for a cancelled order is put back', async ({ page, openPage }, info) => {
  test.slow();
  const picker = await openPage();
  await goToWork(picker, `empties-${info.project.name}`);
  await startShopping(page, info, 'gives-up');
  await add(page, 'Peanut butter');
  await placeOrder(page);
  await pay(page);
  const shortId = orderId(page).slice(0, 8);
  await picker.getByRole('button', { name: new RegExp(`order ${shortId}$`) }).click();
  await picker.getByRole('button', { name: 'Got it' }).click();
  await picker.getByRole('button', { name: `Hand back order ${shortId}` }).click();
  await picker.getByRole('button', { name: 'Hand it back' }).click();
  await expect(status(picker, 'Orders to pick')).toBeFocused();

  await expect(status(page, 'Paid')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel order' }).click();
  // Any picker can do it, so it does not matter that this one had the order before.
  const toPutBack = picker.getByRole('region', { name: 'To put back' });
  const done = toPutBack.getByRole('button', { name: new RegExp(`order ${shortId}$`) });
  await expect(done).toBeVisible();
  await expect(toPutBack).toContainText('Peanut butter');
  await expectSoundPage(picker);
  await done.click();
  await expect(done).toHaveCount(0);
  await expect(picker.locator(':focus')).toHaveText(/^(To put back|Orders to pick)$/);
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
