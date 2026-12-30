import { expect, test } from '@playwright/test';
import { watchPolicy } from './test';

test('text that was smuggled into a page never runs as code', async ({ page, context }) => {
  const blocked = await watchPolicy(context);
  // As if the server had put something a customer typed into the page without escaping it.
  await page.route('/login', async (route) => {
    const response = await route.fetch();
    const smuggled =
      '<script>document.title = "taken over"</script>' +
      '<script src="/api/anything.js"></script>' +
      '<img src="/missing.png" onerror="document.title = \'taken over\'" alt="">';
    const body = (await response.text()).replace(/<body[^>]*>/, (tag) => tag + smuggled);
    expect(body).toContain(smuggled);
    await route.fulfill({ response, body });
  });
  await page.goto('/login');
  await expect.poll(() => blocked).toHaveLength(3);
  expect(blocked.every((what) => what.startsWith('script-src'))).toBe(true);
  // The page itself still works.
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Enter a valid email address')).toBeVisible();
  await expect(page).toHaveTitle(/^Sign in/);
});

test('every page has a policy with a secret of its own', async ({ request }) => {
  const nonces = new Set<string>();
  for (const path of ['/login', '/login', '/shop', '/manage/stock', '/no-such-page']) {
    const response = await request.get(path);
    const policy = response.headers()['content-security-policy']!;
    expect(policy, path).toContain("frame-ancestors 'none'");
    expect(policy, path).not.toContain('unsafe');
    const nonce = /script-src[^;]* 'nonce-([^']+)'/.exec(policy)![1]!;
    nonces.add(nonce);
    const scripts = (await response.text()).match(/<script\b[^>]*>/g) ?? [];
    expect(scripts.length, path).toBeGreaterThan(0);
    for (const script of scripts) expect(script, path).toContain(`nonce="${nonce}"`);
  }
  expect(nonces.size).toBe(5);
});
