import { expect, test } from '@playwright/test';
import {
  add,
  expectSoundPage,
  fillAddress,
  fillLogin,
  pay,
  placeOrder,
  startShopping,
} from './helpers';

test('a customer searches, fills a cart, orders and pays', async ({ page }, info) => {
  await startShopping(page, info, 'buys');

  await page.getByRole('searchbox').fill('bananna');
  await expect(page.getByRole('heading', { name: 'Results for “bananna”' })).toBeVisible();
  await page.getByRole('button', { name: 'Add Bananas' }).click();
  await page.getByRole('button', { name: 'One more Bananas' }).click();
  await page.getByRole('button', { name: 'One more Bananas' }).click();
  await page.getByRole('link', { name: 'Cart (3)' }).click();

  await expect(page.getByText('Add ₹64 more for free delivery.')).toBeVisible();
  const order = page.getByRole('button', { name: 'Place order for ₹160' });
  await order.click();
  await expect(page.getByText('Enter a name')).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await fillAddress(page);
  await order.click();

  await expect(page.getByRole('heading', { name: 'Waiting for payment' })).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText(/^(10:00|9:\d\d)$/);
  await page.getByRole('button', { name: 'Pay ₹160' }).click();
  await page.getByRole('button', { name: 'Approve ₹160' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Paid' })).toBeVisible();

  await page.getByRole('link', { name: 'Orders' }).click();
  await expect(page.getByRole('link', { name: /Paid.*₹160.*3 items/s })).toBeVisible();
  await page.getByRole('link', { name: 'Cart', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your cart is empty' })).toBeVisible();
});

test('a declined payment can be tried again', async ({ page }, info) => {
  await startShopping(page, info, 'declined');
  await add(page, 'Granola');
  await placeOrder(page);

  await page.getByRole('button', { name: /^Pay/ }).click();
  await page.getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByText('The payment was declined. You can try again.')).toBeVisible();
  await pay(page);
});

test('cancelling a paid order sends the money back', async ({ page }, info) => {
  await startShopping(page, info, 'cancels');
  await add(page, 'Rolled oats');
  await placeOrder(page);
  await pay(page);

  await page.getByRole('button', { name: 'Cancel order' }).click();
  // The refund is sent by the worker, and the page notices without a reload.
  await expect(page.getByRole('heading', { level: 1, name: 'Refunded' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText('₹199 was refunded.')).toBeVisible();
});

test('a shortage is explained before and during checkout', async ({ page }, info) => {
  await startShopping(page, info, 'shortage');
  await add(page, 'Honey');
  const cart = (await (await page.request.get('/api/cart')).json()) as {
    lines: { id: string }[];
  };
  // More than the shelf holds, as if others bought it after it was added.
  await page.request.put(`/api/cart/items/${cart.lines[0]!.id}`, { data: { qty: 20 } });

  await page.goto('/shop/cart');
  await expect(page.getByText(/^(Only \d+ left|Out of stock)/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Place order/ })).toBeDisabled();
});

test('a visitor can browse, and signs in to add', async ({ page }, info) => {
  await page.goto('/shop');
  await page.getByRole('link', { name: 'Frozen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Frozen' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(20);

  await page.getByRole('link', { name: 'Sign in to add Green peas' }).click();
  await fillLogin(page, `visitor-${info.project.name}`);
  await expect(page).toHaveURL('/shop?category=frozen');
  await expect(page.getByRole('button', { name: 'Add Green peas' })).toBeVisible();
});

test('shop pages are accessible and fit the screen', async ({ page }, info) => {
  await startShopping(page, info, 'scanned');
  await add(page, 'Rusk');
  await expectSoundPage(page);
  await page.goto('/shop/cart');
  await expect(page.getByRole('heading', { name: 'Your cart' })).toBeVisible();
  await expectSoundPage(page);
  await placeOrder(page);
  await expectSoundPage(page);
  await page.getByRole('button', { name: /^Pay/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectSoundPage(page);
});
