import { test, expect } from '@playwright/test';
import { ensureTestUser } from './helpers/test-user';
import { signIn, createProject, cleanupProject } from './helpers/test-project';
import { createAdocFile, setMainFile, openProject, openFile, expandPreview, waitCollabSynced } from './helpers/editor';

// End-to-end guard for NATIVE on-screen diagram rendering in the HTML preview. The heavy engines
// (mermaid) run only in a real browser — a seam the unit suites cannot exercise — so this is the test
// that would have caught the shipped defects:
//   - mermaid labels vanished (foreignObject HTML labels were stripped by the svg-profile sanitizer),
//   - a malformed diagram painted mermaid's giant "Syntax error" bomb graphic instead of failing soft.
// It asserts a real `[mermaid]` diagram renders to an <svg> whose shape LABELS are visible, that a
// `[stem]` math block typesets alongside it, and that no bomb / no raw diagram source survives.

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

async function fileId(page: import('@playwright/test').Page, projectId: string, name: string): Promise<string> {
  const tree = await page.request.get(`${API}/projects/${projectId}/files`).then((r) => r.json());
  const node = (tree.children as Array<{ id: string; name: string }>).find((c) => c.name === name);
  if (!node) throw new Error(`file ${name} not found`);
  return node.id;
}

/** The lines of a small mermaid diagram with these block attributes. */
function diagram(attributes: string): string[] {
  return [`[${attributes}]`, '----', 'graph LR', '  A --> B', '----', ''];
}

test.describe('preview diagram (mermaid) rendering', () => {
  // The heavy diagram engine is lazy-imported and renders on the main thread; give headroom under CI load.
  test.describe.configure({ timeout: 90_000 });

  test.beforeAll(async () => {
    await ensureTestUser();
  });

  let projectId: string;

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    projectId = await createProject(page, `Diagrams ${Date.now()}`);
  });

  test.afterEach(async ({ page }) => {
    if (projectId) await cleanupProject(page, projectId);
  });

  test('renders a mermaid diagram with visible labels and a math block, with no bomb or raw source', async ({
    page,
  }) => {
    await createAdocFile(
      page,
      projectId,
      'doc.adoc',
      [
        '= Diagrams',
        ':stem:',
        '',
        'A flowchart:',
        '',
        '[mermaid]',
        '----',
        'graph LR',
        '  A[Square Rect] -- Link text --> B((Circle))',
        '  A --> C(Round Rect)',
        '----',
        '',
        'And math: stem:[sqrt(4) = 2].',
        '',
      ].join('\n'),
    );
    await setMainFile(page, projectId, await fileId(page, projectId, 'doc.adoc'));

    await openProject(page, projectId);
    await openFile(page, 'doc.adoc');
    await waitCollabSynced(page);
    await expandPreview(page);

    const output = page.getByTestId('asciidoc-output');

    // The diagram placeholder is hydrated client-side into an <svg> by the lazily-imported engine.
    const diagramSvg = output.locator('.adc-diagram svg');
    await expect(diagramSvg.first()).toBeVisible({ timeout: 45_000 });

    // The shape labels must be present as real text in the RENDERED SVG — not the preserved inert
    // source. `renderDiagrams` keeps the source in a hidden `.adc-diagram-source` child for idempotent
    // re-renders, so asserting on the whole container's text would pass even with blank labels (the
    // foreignObject-stripping regression). Assert on the injected output node, which holds only the SVG.
    const renderedText = (await output.locator('.adc-diagram-output').first().textContent()) ?? '';
    expect(renderedText).toContain('Square Rect');
    expect(renderedText).toContain('Circle');
    expect(renderedText).toContain('Round Rect');
    // No mermaid error bomb in the rendered SVG.
    expect(renderedText).not.toContain('Syntax error');

    // The preserved source is kept for idempotency but must be HIDDEN (never shown as raw text).
    await expect(output.locator('.adc-diagram-source').first()).toBeHidden();

    // The math block typesets alongside the diagram (native MathML in Chromium).
    await expect(output.locator('math').first()).toBeVisible({ timeout: 45_000 });
  });

  test('draws each mermaid diagram with the theme that its block or the document names', async ({ page }) => {
    await createAdocFile(
      page,
      projectId,
      'themes.adoc',
      ['= Themes', '', ...diagram('mermaid'), ':mermaid-theme: forest', '', ...diagram('mermaid'), ...diagram('mermaid,theme="neutral"'), ...diagram('mermaid,theme=dark')].join('\n'),
    );
    await setMainFile(page, projectId, await fileId(page, projectId, 'themes.adoc'));

    await openProject(page, projectId);
    await openFile(page, 'themes.adoc');
    await waitCollabSynced(page);
    await expandPreview(page);

    const nodes = page.getByTestId('asciidoc-output').locator('.adc-diagram-output g[data-id="A"] rect');
    await expect(nodes).toHaveCount(4, { timeout: 45_000 });
    const fills = await nodes.evaluateAll((all) => all.map((node) => node.getAttribute('fill')));
    expect(fills.slice(1, 3)).toEqual(['#cde498', '#eeeeee']);
    expect(new Set(fills).size).toBe(4);
    // A dark theme brings the background that its light lines need.
    await expect(page.getByTestId('asciidoc-output').locator('.adc-diagram-output > svg > rect:first-child')).toHaveCount(1);
  });

  test('draws a mermaid diagram with its configuration file, and says when there is none', async ({ page }) => {
    await createAdocFile(page, projectId, 'look.json', '{"theme": "base", "themeVariables": {"primaryColor": "#fedcba"}}');
    await createAdocFile(page, projectId, 'configs.adoc', ['= Configs', '', ...diagram('mermaid,config=look.json'), ...diagram('mermaid,config=gone.json')].join('\n'));
    await setMainFile(page, projectId, await fileId(page, projectId, 'configs.adoc'));

    await openProject(page, projectId);
    await openFile(page, 'configs.adoc');
    await waitCollabSynced(page);
    await expandPreview(page);

    const nodes = page.getByTestId('asciidoc-output').locator('.adc-diagram-output g[data-id="A"] rect');
    await expect(nodes).toHaveCount(2, { timeout: 45_000 });
    await expect(nodes.first()).toHaveAttribute('fill', '#fedcba');
    await expect(nodes.last()).not.toHaveAttribute('fill', '#fedcba');
    await expect(page.getByText(/no configuration file "gone\.json"/)).toBeVisible();
  });
});
