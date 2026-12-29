import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { expectNoSidewaysScroll, signIn } from './helpers';

const homes = [
  { role: 'Customer', path: '/shop', heading: 'Everything on the shelves' },
  { role: 'Picker', path: '/pick', heading: 'Indiranagar store' },
  { role: 'Manager', path: '/manage', heading: 'Indiranagar store' },
] as const;

for (const { role, path, heading } of homes) {
  test(`${role} signs in, stays signed in, and signs out`, async ({ page }) => {
    await signIn(page, role);
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    // The shop stays open to visitors; everything personal asks for a sign-in again.
    if (role === 'Customer') {
      await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
    } else {
      await expect(page).toHaveURL(/\/login/);
    }
    await page.goto(role === 'Customer' ? '/shop/orders' : path);
    await expect(page).toHaveURL(/\/login/);
  });

  test(`${role} page has no detectable accessibility problems`, async ({ page }) => {
    await signIn(page, role);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.getByRole('status')).toHaveCount(0);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await expectNoSidewaysScroll(page);
  });
}

test('sign-in page has no detectable accessibility problems', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('a visitor returns to the page they asked for', async ({ page }) => {
  await page.goto('/manage');
  await expect(page).toHaveURL('/login?next=%2Fmanage');
  await page.getByLabel('Email').fill('manager@darkstore.test');
  await page.getByLabel('Password').fill('e2e-password');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/manage');
});

test('a customer is told the manager page is not theirs, and the API agrees', async ({ page }) => {
  await signIn(page, 'Customer');
  await page.goto('/manage');
  await expect(page.getByRole('heading', { name: 'This page is for managers' })).toBeVisible();
  expect((await page.request.get('/api/manager/overview')).status()).toBe(403);
});

test('sign-in problems are explained next to the form', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Enter a valid email address')).toBeVisible();
  await expect(page.getByLabel('Email')).toBeFocused();

  await page.getByLabel('Email').fill('manager@darkstore.test');
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'do not match' })).toBeVisible();
});

test('an expired access token is renewed without the user noticing', async ({ page, context }) => {
  await signIn(page, 'Manager');
  await context.clearCookies({ name: 'ds_access' });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Running low' })).toBeVisible();
  await expect(page).toHaveURL('/manage');
});
