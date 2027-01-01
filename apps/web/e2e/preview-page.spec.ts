import { test, expect, type Page } from '@playwright/test';
import { ensureTestUser } from './helpers/test-user';
import { signIn, createProject, cleanupProject } from './helpers/test-project';
import { createAdocFile, editorContent, expandPreview, openFile, openProject, waitCollabSynced } from './helpers/editor';
import { resetEditorPreferences, setEditorPreferences } from './helpers/editor-preferences';
import { distanceFromTop, previewContent, previewFrame, previewScroller, selectPreviewStyle } from './helpers/preview';

/**
 * The HTML preview shows the document on a page of its own, the page that the HTML export writes. What the
 * document brings with it works there and stays there, and the page takes part in the app around it.
 */

const DOCUMENT = [
  '= Visitor handbook',
  '',
  'Welcome. See https://example.com/docs[the docs].',
  '',
  '++++',
  '<style>body { background: rgb(253, 246, 227); } button { display: none; } .card { border: 2px solid rgb(181, 137, 0); }</style>',
  '<div class="card">Opening hours</div>',
  '<form action="https://example.com/search"><label>Room <input name="q"></label> <input type="submit" value="Find"></form>',
  '<dialog open>The café is closed in January.</dialog>',
  '++++',
  '',
  'NOTE: A note.',
  '',
  'TIP: A tip.',
  '',
  'IMPORTANT: Something important.',
  '',
  'WARNING: A warning.',
  '',
  'CAUTION: Take care.',
  '',
  '* [x] Done',
  '* [ ] Open',
  '',
  '----',
  'start # <1>',
  '----',
  '<1> The first.',
  '',
  ...Array.from({ length: 60 }, (_, index) => [`Paragraph ${index + 1} of the handbook.`, '']).flat(),
  'The last words.',
].join('\n');

const STYLES = ['asciidoctor', 'print', 'asciidocollab'] as const;

/** What happens to a script that stands in the page, and what the page says it does not do. */
async function expectNoScriptRuns(page: Page, state: string): Promise<void> {
  const found = await previewScroller(page).evaluate((root) => {
    const view = root.ownerDocument.defaultView;
    const script = root.ownerDocument.createElement('script');
    script.textContent = 'window.scriptRan = true;';
    root.ownerDocument.body.append(script);
    script.remove();
    return {
      ran: view !== null && 'scriptRan' in view,
      policy: root.querySelector('head > meta:nth-child(2)')?.getAttribute('content') ?? '',
    };
  });
  expect(found.ran, `a script in the page, ${state}`).toBe(false);
  expect(found.policy, `the policy of the page, ${state}`).toMatch(/script-src 'none'; form-action 'none'/);
}

test.describe('the page of the preview', () => {
  test.describe.configure({ timeout: 120_000 });

  let projectId: string;

  test.beforeEach(async ({ page }) => {
    await ensureTestUser();
    await signIn(page);
    await setEditorPreferences(page, { previewStyle: 'asciidocollab', scrollSyncEnabled: false });
    projectId = await createProject(page, `Preview Page ${Date.now()}`);
    await createAdocFile(page, projectId, 'main.adoc', DOCUMENT);
    // Keeps the workers of the page, so that a test can end them.
    await page.addInitScript(() => {
      const workers: Worker[] = [];
      Reflect.set(globalThis, 'startedWorkers', workers);
      globalThis.Worker = class extends Worker {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          workers.push(this);
        }
      };
    });
  });

  test.afterEach(async ({ page }) => {
    await cleanupProject(page, projectId);
    await resetEditorPreferences(page);
  });

  /** Opens the handbook with its preview. */
  const open = async (page: Page): Promise<void> => {
    await openProject(page, projectId);
    await openFile(page, 'main.adoc', 'Visitor handbook');
    await waitCollabSynced(page);
    await expandPreview(page);
    await expect(previewContent(page)).toContainText('The last words.', { timeout: 20_000 });
  };

  test('no script runs in it: at first, in every style and theme, when empty, after a reload and when rendering failed', async ({ page }) => {
    await open(page);
    await expectNoScriptRuns(page, 'at first');
    for (const style of STYLES) {
      await selectPreviewStyle(page, style);
      await expectNoScriptRuns(page, style);
    }
    await page.evaluate(() => document.documentElement.classList.toggle('dark'));
    await expectNoScriptRuns(page, 'the other theme');

    // The browser offers to load a frame again. The document comes back with the page.
    await previewScroller(page).evaluate((root) => root.ownerDocument.defaultView?.location.reload());
    await expect(previewContent(page)).toContainText('The last words.', { timeout: 20_000 });
    await expectNoScriptRuns(page, 'loaded again');

    await editorContent(page).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await expect(previewContent(page)).toBeEmpty({ timeout: 20_000 });
    await expectNoScriptRuns(page, 'an empty document');

    await expect(async () => {
      await page.evaluate(() => {
        for (const worker of Reflect.get(globalThis, 'startedWorkers')) worker.dispatchEvent(new ErrorEvent('error'));
      });
      await expect(page.getByTestId('engine-failure-notice')).toBeVisible({ timeout: 300 });
    }).toPass({ timeout: 30_000 });
    await expectNoScriptRuns(page, 'after a failure');
  });

  test('styles, forms and dialogs of a document work in it, and do nothing to the app', async ({ page }) => {
    const sent: string[] = [];
    page.on('request', (request) => {
      if (request.url().startsWith('https://example.com/')) sent.push(request.url());
    });
    await open(page);
    await expect(previewFrame(page).locator('body')).toHaveCSS('background-color', 'rgb(253, 246, 227)');
    await expect(previewContent(page).locator('.card')).toHaveCSS('border-top-color', 'rgb(181, 137, 0)');
    await expect(previewContent(page).getByText('The café is closed in January.')).toBeVisible();
    await expect(page.getByTestId('scroll-sync-toggle')).toBeVisible();

    const address = page.url();
    await previewContent(page).getByLabel('Room').fill('12');
    await previewContent(page).getByRole('button', { name: 'Find' }).click();
    await page.waitForTimeout(500);
    expect(sent).toEqual([]);
    expect(page.url()).toBe(address);
    await expect(previewContent(page).getByLabel('Room')).toHaveValue('12');
  });

  test('no form sends anything, whatever it names and however it is sent', async ({ page }) => {
    const posts: string[] = [];
    await createAdocFile(page, projectId, 'forms.adoc', [
      '= Forms',
      '',
      '++++',
      '<form method="post" enctype="text/plain" action="/forms/one"><input aria-label="Word" name="word">',
      '<button>Here</button><button formtarget="_top">In the window</button><button formtarget="_blank">In a tab</button>',
      '<button formaction="/forms/two">Elsewhere</button></form>',
      '<form id="apart" method="post" action="/forms/three"></form><button form="apart">From outside</button>',
      '++++',
    ].join('\n'));
    await openProject(page, projectId);
    await openFile(page, 'forms.adoc', 'Forms');
    await expandPreview(page);
    page.context().on('request', (request) => {
      if (request.url().includes('/forms/')) posts.push(request.url());
    });
    for (const name of ['Here', 'In the window', 'In a tab', 'Elsewhere', 'From outside']) {
      await previewContent(page).getByRole('button', { name, exact: true }).click({ timeout: 20_000 });
    }
    await previewContent(page).getByLabel('Word').press('Enter');
    await page.waitForTimeout(500);
    expect(posts).toEqual([]);
    expect(page.context().pages()).toHaveLength(1);
    await expect(previewContent(page).getByRole('button', { name: 'Here', exact: true })).toBeVisible();
  });

  test('a formula is as fixed as in the exported file where the browser draws no MathML, and its links work', async ({ page }) => {
    await createAdocFile(page, projectId, 'formula.adoc', [
      '= Energy',
      ':stem: latexmath',
      '',
      '[stem]',
      '++++',
      String.raw`\toggle{\href{https://example.com/energy}{energy}}{\href{javascript:run()}{mass}}\endtoggle`,
      '++++',
    ].join('\n'));
    await page.addInitScript(() => {
      Reflect.deleteProperty(globalThis, 'MathMLElement');
      Reflect.set(globalThis, 'openedAddresses', []);
      globalThis.open = (address) => {
        Reflect.get(globalThis, 'openedAddresses').push(String(address));
        return null;
      };
    });
    await openProject(page, projectId);
    await openFile(page, 'formula.adoc', 'Energy');
    await expandPreview(page);
    const formula = previewContent(page).locator('mjx-container');
    await expect(formula).toHaveCount(1, { timeout: 30_000 });
    await formula.evaluate((element) => { element.dataset.first = ''; });
    await formula.click();
    await formula.click();
    await expect.poll(() => page.evaluate(() => Reflect.get(globalThis, 'openedAddresses')))
      .toEqual(['https://example.com/energy', 'https://example.com/energy']);
    await expect(formula).toHaveAttribute('data-first', '');
    await expect(formula.locator('[href^="javascript"]')).toHaveCount(0);
    await expectNoScriptRuns(page, 'with such a formula');
  });

  test('admonitions have their icons, a checklist its boxes and callouts their numbers, in every style', async ({ page }) => {
    await open(page);
    for (const style of STYLES) {
      await selectPreviewStyle(page, style);
      const icons = previewContent(page).locator('.admonitionblock td.icon i');
      await expect(icons).toHaveCount(5);
      const masks = await icons.evaluateAll((elements) => elements.map((element) => {
        const drawn = getComputedStyle(element, '::before');
        return { picture: /^url\(/.test(drawn.maskImage), width: Number.parseFloat(drawn.width) };
      }));
      for (const mask of masks) expect(mask, style).toEqual({ picture: true, width: expect.any(Number) });
      for (const mask of masks) expect(mask.width, style).toBeGreaterThan(12);

      const boxes = previewContent(page).locator('.checklist-box');
      await expect(boxes).toHaveCount(2);
      expect(await boxes.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().width > 5)), style)
        .toEqual([true, true]);
      expect(await previewContent(page).locator('pre .conum').evaluate((element) =>
        element.getBoundingClientRect().width > 0 || (element.nextElementSibling?.getBoundingClientRect().width ?? 0) > 0), style).toBe(true);
    }
  });

  test('the divider can be dragged over it and back', async ({ page }) => {
    await open(page);
    const divider = page.getByTestId('preview-resize-handle');
    const box = await divider.boundingBox();
    if (box === null) throw new Error('The divider is not on screen.');
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const dividerX = (): Promise<number> =>
      divider.evaluate((element) => element.getBoundingClientRect().x + element.getBoundingClientRect().width / 2);

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 120, y, { steps: 4 });
    await expect.poll(dividerX).toBeCloseTo(x - 120, -1);
    // Towards the right, the pointer is ahead of the divider, above the page.
    await page.mouse.move(x - 40, y);
    await expect.poll(dividerX).toBeCloseTo(x - 40, -1);
    await page.mouse.up();
    await page.mouse.move(x - 200, y);
    await expect.poll(dividerX).toBeCloseTo(x - 40, -1);
    await previewContent(page).getByText('the docs').hover();
  });

  test('the document comes back, and the app stays, when another page was opened in the frame', async ({ page }) => {
    await open(page);
    await previewScroller(page).evaluate((root) => {
      const view = root.ownerDocument.defaultView;
      if (view !== null) view.location.href = 'http://127.0.0.1:4/';
    });
    await expect(previewContent(page)).toContainText('The last words.', { timeout: 20_000 });
    await expect(editorContent(page)).toBeVisible();
    await expectNoScriptRuns(page, 'after another page');
  });

  test('it can be scrolled and clicked after a press in the app that opened a menu', async ({ page }) => {
    await open(page);
    await editorContent(page).getByText('Take care.').click({ button: 'right' });
    // The press leads the preview to its line. Chromium ignores the wheel until the preview is there.
    const pressed = previewContent(page).locator('.admonitionblock').filter({ hasText: 'Take care.' });
    await expect.poll(async () => Math.abs(await distanceFromTop(pressed))).toBeLessThan(2);
    const box = await page.getByTestId('preview-frame').boundingBox();
    if (box === null) throw new Error('The preview is not on screen.');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 100_000);
    await expect(previewContent(page).getByText('The last words.')).toBeInViewport();
    await previewContent(page).getByText('The last words.').click();
  });

  test('a refresh leaves the keyboard in the editor when something in the page had it before', async ({ page }) => {
    await open(page);
    await previewContent(page).getByText('the docs').focus();
    await editorContent(page).getByText('Visitor handbook').click();
    await page.keyboard.press('End');
    const words = ' for everybody who comes to see us this year';
    await page.keyboard.type(words, { delay: 60 });
    await expect(previewContent(page).getByRole('heading', { level: 1 })).toHaveText(`Visitor handbook${words}`, { timeout: 20_000 });
    await expect(editorContent(page)).toBeFocused();
  });

  test('the keyboard goes into it and out again, and the shortcuts of the app work from there', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: /collapse preview/i }).focus();
    await page.keyboard.press('Tab');
    await expect(previewContent(page).getByText('the docs')).toBeFocused();
    await page.keyboard.press('End');
    await expect(previewContent(page).getByText('The last words.')).toBeInViewport();

    await page.keyboard.press('Control+Shift+o');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');

    await previewContent(page).getByText('the docs').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: /collapse preview/i })).toBeFocused();
  });

  test('a press in it closes an open menu of the app', async ({ page }) => {
    await open(page);
    await page.getByTestId('preview-style').click();
    await expect(page.getByRole('option').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('option')).toHaveCount(0);

    await page.getByRole('button', { name: 'Admin User' }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    const box = await page.getByTestId('preview-frame').boundingBox();
    if (box === null) throw new Error('The preview is not on screen.');
    await page.mouse.click(box.x + 20, box.y + 300);
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  test('a middle click opens a link in a new tab, and leaves the document', async ({ page, context }) => {
    const notices = `${new URL(page.url()).origin}/THIRD-PARTY-NOTICES.txt`;
    await createAdocFile(page, projectId, 'links.adoc', `= Links\n\nSee ${notices}[the notices].`);
    await openProject(page, projectId);
    await openFile(page, 'links.adoc', 'Links');
    await expandPreview(page);
    const tab = context.waitForEvent('page');
    await previewContent(page).getByText('the notices').click({ button: 'middle', timeout: 20_000 });
    const opened = await tab;
    await opened.waitForURL(notices);
    await expect(previewContent(page)).toContainText('See the notices.');
  });

  test('its text can be found, and is there when the browser prints', async ({ page }) => {
    await open(page);
    const found = await previewScroller(page).evaluate((root) => {
      const view = root.ownerDocument.defaultView;
      const isFound = view !== null && Reflect.apply(Reflect.get(view, 'find'), view, ['The last words.']);
      return { isFound, selected: root.ownerDocument.getSelection()?.toString() };
    });
    expect(found).toEqual({ isFound: true, selected: 'The last words.' });
    await expect(previewContent(page).getByText('The last words.')).toBeInViewport();

    await page.emulateMedia({ media: 'print' });
    await expect(page.getByTestId('preview-frame')).toBeVisible();
    await expect(previewContent(page).getByText('The last words.')).toBeInViewport();
    const printed = await page.pdf();
    expect(printed.length).toBeGreaterThan(10_000);
  });
});
