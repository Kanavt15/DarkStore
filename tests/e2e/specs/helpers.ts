import { expect, type Page } from '@playwright/test';

export const PASSWORD = 'e2e-password';

export async function signIn(page: Page, role: 'Customer' | 'Picker' | 'Manager') {
  await page.goto('/login');
  await page.getByRole('button', { name: new RegExp(`^${role}`) }).click();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}
