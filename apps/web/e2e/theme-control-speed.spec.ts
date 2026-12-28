import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_THEME_YAML } from '@asciidocollab/shared/theme';
import { createAdocFile, EDITOR_EDITABLE_TIMEOUT, openProject } from './helpers/editor';
import { cleanupProject, createProject, signIn } from './helpers/test-project';
import { ensureTestUser } from './helpers/test-user';

// A control shows its new value at once, also while the sample is being drawn: in the largest theme file there
// is, with every setting on the page. Nothing may run beside this, so it is one of the timing specs.

const FILE = 'house-theme.yml';
/** What a member waits at most. A view that is drawn as a whole for each press takes 250 ms on the same computer. */
const LIMIT_MS = 100;
/** The time of {@link fixedWork} on the computer that this limit was measured on. */
const USUAL_WORK_MS = 18;
/** Room for the uneven speed of a shared computer, which still finds a view that is drawn as a whole. */
const CI_ROOM = 1.6;
const PRESSES = 9;

/** Times a piece of work that is always the same: building, laying out and removing a list. It tells how slow this computer is right now. */
const fixedWork = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const start = performance.now();
    const list = document.createElement('div');
    for (let row = 0; row < 3000; row += 1) {
      const item = document.createElement('p');
      item.textContent = `Row ${row}`;
      list.append(item);
    }
    document.body.append(list);
    list.getBoundingClientRect();
    list.remove();
    return performance.now() - start;
  });

const middle = (times: readonly number[]): number => times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)];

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

    const measure = async () => {
      const times: number[] = [];
      const work: number[] = [];
      for (let press = 0; times.length < PRESSES && press < 4 * PRESSES; press += 1) {
        const time = await answerTime(page, 'base.font-size');
        // Only those count during which the sample was drawn.
        if ((await sample.getAttribute('aria-busy')) === 'true') {
          times.push(time);
          work.push(await fixedWork(page));
        }
        await page.waitForTimeout(400);
      }
      expect(times).toHaveLength(PRESSES);
      // The middle one, as another program of the computer can hold up any single one.
      return { time: middle(times), limit: process.env.CI ? LIMIT_MS * CI_ROOM * Math.max(1, middle(work) / USUAL_WORK_MS) : LIMIT_MS, work: middle(work) };
    };
    const usual = await measure();
    const closed = panel.getByRole('button', { name: /^More settings/, expanded: false });
    while ((await closed.count()) > 0) await closed.first().click();
    const all = await measure();
    for (const { time, limit } of [usual, all]) expect(time).toBeLessThan(limit);
  });
});
