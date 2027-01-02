import { expect, type BrowserContext } from '@playwright/test';

/**
 * Waits until a tab with `address` is open, and that address has answered.
 *
 * The browser is asked for its tabs, and not Playwright for its pages. Playwright waits for the browser to say that a new tab
 * went to its address. Chromium sometimes leaves that message out when the tab gets there while Playwright connects to it. The
 * tab is open and shows its document then, but there is never a `page` event for it.
 *
 * @param context - The context that the tab belongs to.
 * @param address - Where the tab leads; no other tab may be there.
 * @param open - What opens the tab.
 */
export async function expectTabOpened(context: BrowserContext, address: string, open: () => Promise<void>): Promise<void> {
  const browser = context.browser();
  if (browser === null) throw new Error('The context has no browser of its own.');
  const session = await browser.newBrowserCDPSession();
  const tabs = async () => {
    const { targetInfos } = await session.send('Target.getTargets');
    return targetInfos.filter(({ type, url }) => type === 'page' && url === address);
  };
  expect(await tabs(), `tabs with ${address} before`).toHaveLength(0);
  const answer = context.waitForEvent('response', (response) => response.url() === address);
  await open();
  await expect.poll(tabs, `tabs with ${address}`).toHaveLength(1);
  const answered = await answer;
  expect(answered.ok()).toBe(true);
  await session.detach();
}
