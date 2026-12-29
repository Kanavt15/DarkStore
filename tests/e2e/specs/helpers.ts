import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { testEmail, type Journey } from '../people';

export const PASSWORD = 'e2e-password';

export async function signIn(page: Page, role: 'Customer' | 'Picker' | 'Manager') {
  await page.goto('/login');
  await page.getByRole('button', { name: new RegExp(`^${role}`) }).click();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

/** Nothing may be wider than the screen; content that must be is scrolled inside its own box. */
export async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${page.url()} is wider than the screen`).toBeLessThanOrEqual(0);
}

/** `who` is a name from people.ts. */
export async function fillLogin(page: Page, who: string) {
  await page.getByLabel('Email').fill(testEmail(who));
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function startShopping(page: Page, info: TestInfo, journey: Journey) {
  await page.goto('/login');
  await fillLogin(page, `${journey}-${info.project.name}`);
  await expect(page).toHaveURL('/shop');
}

/** Opens a search and adds one of the product. */
export async function add(page: Page, name: string) {
  await page.goto(`/shop?q=${encodeURIComponent(name)}`);
  // The page shows the new quantity at once, before the server has saved it.
  const saved = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.ok(),
  );
  await page.getByRole('button', { name: `Add ${name}`, exact: true }).click();
  await saved;
  await expect(page.getByRole('button', { name: `One less ${name}`, exact: true })).toBeVisible();
}

export async function fillAddress(page: Page) {
  await page.getByLabel('Name', { exact: true }).fill('Test Shopper');
  await page.getByLabel('Mobile number').fill('9876543210');
  await page.getByLabel('Flat, building and street').fill('12, 100 Feet Road');
  await page.getByLabel('PIN code').fill('560038');
}

export async function placeOrder(page: Page) {
  await page.goto('/shop/cart');
  await fillAddress(page);
  await page.getByRole('button', { name: /^Place order/ }).click();
  await expect(page).toHaveURL(/\/shop\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: 'Waiting for payment' })).toBeVisible();
}

export async function expectSoundPage(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await expectNoSidewaysScroll(page);
}

export async function pay(page: Page) {
  await page.getByRole('button', { name: /^Pay/ }).click();
  await page.getByRole('button', { name: /^Approve/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Paid' })).toBeVisible();
}
