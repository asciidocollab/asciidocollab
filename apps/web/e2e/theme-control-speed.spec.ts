import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_THEME_YAML } from '@asciidocollab/shared/theme';
import { createAdocFile, EDITOR_EDITABLE_TIMEOUT, openProject } from './helpers/editor';
import { cleanupProject, createProject, signIn } from './helpers/test-project';
import { ensureTestUser } from './helpers/test-user';

// A control shows its new value at once, also while the sample is being drawn: in the largest theme file there
// is, with every setting on the page. Nothing may run beside this, so it is one of the timing specs.

const FILE = 'house-theme.yml';
/** The shared computers of CI have less than half the speed of a member's. A view that is drawn as a whole for each press takes 250 ms on a fast one, so that is still found. */
const LIMIT_MS = process.env.CI ? 250 : 100;
const PRESSES = 9;

/** Presses a button and gives the time until the field has another value and the browser has drawn it. */
const answerTime = (page: Page, key: string): Promise<number> =>
  page.locator(`#theme-design-panel [data-setting="${key}"]`).evaluate(async (row) => {
    const field = row.querySelector('input[role="spinbutton"]');
    const button = row.querySelector('input[role="spinbutton"] ~ * button, input[role="spinbutton"] ~ button');
    if (!(field instanceof HTMLInputElement) || !(button instanceof HTMLButtonElement)) throw new Error('This setting has no stepper.');
    const before = field.value;
    const start = performance.now();
    button.click();
    while (field.value === before) await new Promise((resolve) => requestAnimationFrame(resolve));
    // What is put off here runs once that frame is drawn.
    await new Promise((resolve) => setTimeout(resolve));
    return performance.now() - start;
  });

test.describe('a control of a theme', () => {
  test.describe.configure({ timeout: 180_000 });
  test.beforeAll(ensureTestUser);

  let projectId: string;
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    projectId = await createProject(page, `Theme Speed ${Date.now()}`);
  });
  test.afterEach(async ({ page }) => {
    if (projectId) await cleanupProject(page, projectId);
  });

  test('answers at once while the sample is drawn, also with every setting open', async ({ page }) => {
    await createAdocFile(page, projectId, FILE, DEFAULT_THEME_YAML);
    await openProject(page, projectId);
    await page.getByTestId(`tree-node-${FILE}`).click();
    await page.getByRole('button', { name: 'All settings' }).click({ timeout: 15_000 });
    const panel = page.locator('#theme-design-panel');
    await expect(panel.locator('[data-setting="base.font-size"]').getByRole('spinbutton')).toBeEditable({ timeout: EDITOR_EDITABLE_TIMEOUT });
    const sample = page.getByRole('region', { name: 'PDF preview' });
    await expect(sample.locator('canvas').first()).toBeVisible({ timeout: 120_000 });

    const measure = async (): Promise<number[]> => {
      const times: number[] = [];
      for (let press = 0; times.length < PRESSES && press < 4 * PRESSES; press += 1) {
        const time = await answerTime(page, 'base.font-size');
        // Only those count during which the sample was drawn.
        if ((await sample.getAttribute('aria-busy')) === 'true') times.push(time);
        await page.waitForTimeout(400);
      }
      expect(times).toHaveLength(PRESSES);
      return times.toSorted((a, b) => a - b);
    };
    const usual = await measure();
    const closed = panel.getByRole('button', { name: /^More settings/, expanded: false });
    while ((await closed.count()) > 0) await closed.first().click();
    const all = await measure();
    // The middle one, as another program of the computer can hold up any single one.
    for (const times of [usual, all]) expect(times[Math.floor(PRESSES / 2)]).toBeLessThan(LIMIT_MS);
  });
});
