import {
  expect,
  test as base,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';

export { devices, expect, type Browser, type Page, type WebSocketRoute } from '@playwright/test';

/** Collects whatever the content policy blocks on any page of a context. */
export async function watchPolicy(context: BrowserContext): Promise<string[]> {
  const blocked: string[] = [];
  await context.exposeBinding('reportBlocked', (_, what: string) => blocked.push(what));
  await context.addInitScript(() => {
    const { reportBlocked } = window as unknown as { reportBlocked: (what: string) => void };
    document.addEventListener('securitypolicyviolation', (event) =>
      reportBlocked(`${event.violatedDirective}: ${event.blockedURI} ${event.sample}`),
    );
  });
  return blocked;
}

/** Fails any test in which a page needs something that the content policy forbids. */
export const test = base.extend<{
  /** Somebody else's browser. */
  openPage: (options?: BrowserContextOptions) => Promise<Page>;
}>({
  context: async ({ context }, use) => {
    const blocked = await watchPolicy(context);
    await use(context);
    expect(blocked, 'blocked by the content policy').toEqual([]);
  },
  openPage: async ({ browser }, use) => {
    const opened: { context: BrowserContext; blocked: string[] }[] = [];
    await use(async (options) => {
      const context = await browser.newContext(options);
      opened.push({ context, blocked: await watchPolicy(context) });
      return context.newPage();
    });
    for (const { context, blocked } of opened) {
      expect(blocked, 'blocked by the content policy').toEqual([]);
      await context.close();
    }
  },
});
