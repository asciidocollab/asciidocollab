import { expect, test, type Page } from '@playwright/test';
import { createAdocFile, editorContent, EDITOR_EDITABLE_TIMEOUT, getEditorText, openProject } from './helpers/editor';
import { cleanupProject, createProject, signIn } from './helpers/test-project';
import { ensureTestUser } from './helpers/test-user';

// Both views of a theme are used with the keyboard alone, say what they are and what happened, and can be
// read: in light and in dark, over the full width and in the narrowest panel.

const FILE = 'house-theme.yml';
const THEME = 'extends: default\nbase:\n  font-color: 114477\n  font-size: 11\nrole:\n  warm:\n    font-color: AA3311\n';

const focusedName = (page: Page): Promise<{ readonly name: string; readonly isInPanel: boolean; readonly isVisible: boolean }> =>
  page.evaluate(() => {
    const element = document.activeElement;
    const text = (id: string) => document.querySelector(`#${CSS.escape(id)}`)?.textContent ?? '';
    const labels = element instanceof HTMLInputElement ? [...(element.labels ?? [])].map((label) => label.textContent ?? '') : [];
    const name = element?.getAttribute('aria-label') ?? (element?.getAttribute('aria-labelledby')?.split(' ').map((id) => text(id)).join(' ') || labels.join(' ') || (element?.textContent ?? ''));
    const box = element?.getBoundingClientRect();
    const panel = document.querySelector('#theme-design-panel');
    const top = box === undefined ? null : document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return { name: name.trim(), isInPanel: panel?.contains(element) === true, isVisible: element?.contains(top) === true || top?.contains(element) === true };
  });

/** The texts of a part of the page that are too faint on what is behind them. A picture of a value is not a text. */
const faintTexts = (page: Page, selector: string): Promise<string[]> =>
  page.locator(selector).evaluate((part) => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (context === null) throw new Error('This browser draws nothing.');
    /** What is seen when the colours are laid over each other, the last one on top. */
    const seen = (colours: readonly string[]): number[] => {
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 1, 1);
      for (const colour of colours) {
        context.fillStyle = colour;
        context.fillRect(0, 0, 1, 1);
      }
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const luminance = (colour: readonly number[]): number => {
      const [red, green, blue] = colour.map((channel) => (channel / 255 <= 0.040_45 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const faint: string[] = [];
    for (const element of part.querySelectorAll('*')) {
      const text = [...element.childNodes].filter((node) => node instanceof Text).map((node) => node.textContent ?? '').join('').trim();
      if (text === '' || element.closest('[aria-hidden="true"], :disabled, [aria-disabled="true"], .sr-only') !== null || !element.checkVisibility()) continue;
      const behind: string[] = [];
      for (let at: Element | null = element; at !== null; at = at.parentElement) behind.unshift(getComputedStyle(at).backgroundColor);
      const [low, high] = [luminance(seen(behind)), luminance(seen([...behind, getComputedStyle(element).color]))].toSorted((a, b) => a - b);
      const ratio = (high + 0.05) / (low + 0.05);
      if (ratio < 4.5) faint.push(`${text}: ${ratio.toFixed(2)}`);
    }
    return faint;
  });

const VARIANTS = [
  { colorScheme: 'light', width: 1600, label: 'light, wide' },
  { colorScheme: 'dark', width: 1600, label: 'dark, wide' },
  { colorScheme: 'light', width: 800, label: 'light, narrow' },
  { colorScheme: 'dark', width: 800, label: 'dark, narrow' },
] as const;

for (const { colorScheme, width, label } of VARIANTS) {
  test.describe(`a theme without a mouse: ${label}`, () => {
    test.describe.configure({ timeout: 120_000 });
    test.beforeAll(ensureTestUser);

    let projectId: string;
    test.beforeEach(async ({ page }) => {
      await signIn(page);
      projectId = await createProject(page, `Theme Keys ${Date.now()}`);
      await createAdocFile(page, projectId, FILE, THEME);
      // The account says which one is used, and all tests share the account.
      await page.route('**/auth/me', async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), appTheme: colorScheme } });
      });
      await page.setViewportSize({ width, height: 900 });
      await openProject(page, projectId);
      await page.getByTestId(`tree-node-${FILE}`).click();
      await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /dark/ : /^(?!.*dark)/);
      await expect(page.locator('[data-setting="base.font-color"]').getByRole('textbox')).toBeEditable({ timeout: EDITOR_EDITABLE_TIMEOUT });
    });
    test.afterEach(async ({ page }) => {
      if (projectId) await cleanupProject(page, projectId);
    });

    test('changes, finds and resets a setting, and hears of it', async ({ page }) => {
      const panel = page.locator('#theme-design-panel');
      const said = panel.locator('p[role="status"]');
      expect(await faintTexts(page, '#theme-design-panel')).toEqual([]);
      expect(await panel.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);

      // Every stop on the way through the panel has a name, and is not behind something else.
      await panel.getByRole('button', { name: /^In this theme/ }).focus();
      const names: string[] = [];
      for (let stop = await focusedName(page); stop.isInPanel; stop = await focusedName(page)) {
        expect(stop.name, `after ${names.at(-1)}`).toMatch(/\S/);
        // The tooltip of the stop before it can lie over it while it fades.
        await expect.poll(async () => (await focusedName(page)).isVisible, { message: `after ${names.at(-1)}` }).toBe(true);
        names.push(stop.name);
        expect(names.length).toBeLessThan(200);
        await page.keyboard.press('Tab');
      }
      expect(names.length).toBeGreaterThan(10);

      const colour = panel.locator('[data-setting="base.font-color"]');
      await colour.getByRole('textbox').focus();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('225588');
      await page.keyboard.press('Enter');
      await expect(colour.getByRole('textbox')).toHaveValue(/225588/);
      await colour.getByRole('button', { name: /^More for/ }).focus();
      await page.keyboard.press('Enter');
      await page.getByRole('menuitem', { name: /^Reset to/ }).focus();
      await page.keyboard.press('Enter');
      await expect(said).toContainText('Text, colour');

      await panel.getByRole('searchbox').focus();
      await page.keyboard.type('line height');
      await expect(said).toHaveText(/^\d+ settings found$/);
      await page.keyboard.press('Escape');
    });

    test('goes to the YAML, opens a value there and comes back', async ({ page }) => {
      await page.getByRole('tab', { name: 'Design' }).focus();
      await page.keyboard.press('Tab');
      await expect(page.getByRole('tab', { name: 'YAML' })).toBeFocused();
      await page.keyboard.press('Enter');
      const text = page.getByRole('textbox', { name: 'Theme file, in YAML' });
      await expect(text).toBeVisible();
      await text.focus();
      await page.keyboard.press('Control+Home');
      for (let line = 0; line < 3; line += 1) await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Alt+Enter');
      const popup = page.getByRole('dialog');
      await expect(popup).toHaveAccessibleName(/\S/);
      await expect(popup.getByRole('spinbutton')).toBeFocused();
      const box = await popup.boundingBox();
      expect(box).not.toBeNull();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Escape');
      await expect(editorContent(page)).toBeFocused();
      await expect.poll(() => getEditorText(page)).toMatch(/font-size: (?!11\n)1\d/);
    });
  });
}
