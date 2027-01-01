import { ASCIIDOCTOR_CSS, DARK_TOKENS_CSS, LIGHT_TOKENS_CSS, PRINT_CSS } from '@/lib/html-export/export-css.generated';
import { composeExportCss } from '@/lib/html-export/build-standalone-html';
import { EMPTY_PREVIEW_PAGE, isPreviewPage, PREVIEW_SANDBOX, previewPageCss } from '@/lib/preview/preview-page';

/** The preview's page, as a frame has it under an address. */
const parsed = (address = 'about:srcdoc') =>
  Object.defineProperty(new DOMParser().parseFromString(EMPTY_PREVIEW_PAGE, 'text/html'), 'URL', { value: address });

describe('the page of the preview', () => {
  it('says before anything else what a document cannot do there', () => {
    const [, policy] = parsed().head.children;
    expect(policy.getAttribute('http-equiv')).toBe('Content-Security-Policy');
    for (const rule of ["script-src 'none'", "form-action 'none'", "frame-src 'none'", "object-src 'none'", "base-uri 'none'"]) {
      expect(policy.getAttribute('content')).toContain(rule);
    }
  });

  it('cannot move the app to another page, nor open a dialog of the browser', () => {
    expect(PREVIEW_SANDBOX).not.toMatch(/top-navigation|forms|modals|downloads/);
  });

  it('is told from a page without the policy, one from an address, one that is still loading, and none', () => {
    const page = parsed();
    expect(isPreviewPage(page)).toBe(true);
    page.head.querySelector('[http-equiv]')?.remove();
    expect(isPreviewPage(page)).toBe(false);
    expect(isPreviewPage(parsed('https://docs.example.test/page.html'))).toBe(false);
    const loading = parsed();
    Object.defineProperty(loading, 'readyState', { value: 'loading' });
    expect(isPreviewPage(loading)).toBe(false);
    expect(isPreviewPage(null)).toBe(false);
  });
});

describe('the stylesheet of the preview', () => {
  it.each(['asciidocollab', 'asciidoctor'] as const)('is that of the exported file in the %s style', (style) => {
    expect(previewPageCss(style, false).trim()).toBe(composeExportCss({ style, theme: 'light' }).trim());
    expect(previewPageCss(style, true).trim()).toBe(composeExportCss({ style, theme: 'dark' }).trim());
  });

  it('has the fonts of the app, from where the app serves them', () => {
    const fonts = document.createElement('style');
    fonts.textContent = '@font-face { font-family: Inter; src: url("http://localhost/_next/inter.woff2"); }';
    document.head.append(fonts);
    expect(previewPageCss('asciidocollab', false)).toContain('http://localhost/_next/inter.woff2');
    fonts.remove();
  });

  it('is that of the PDF in the Print style, on surroundings in the colours of the app', () => {
    expect(previewPageCss('print', false)).toContain(PRINT_CSS);
    expect(previewPageCss('print', false)).toContain(LIGHT_TOKENS_CSS);
    expect(previewPageCss('print', true)).toContain(DARK_TOKENS_CSS);
    expect(previewPageCss('print', true)).not.toContain(ASCIIDOCTOR_CSS);
  });
});

describe('the place of an include that is not shown', () => {
  it.each(['asciidocollab', 'asciidoctor', 'print'] as const)('can be told from the text in the %s style', (style) => {
    const css = previewPageCss(style, false);
    expect(css).toMatch(/\.adoc-include-placeholder\s*\{[^}]*border:\s*1px dashed[^}]*cursor:\s*pointer/);
    for (const state of ['hover', 'focus-visible']) expect(css).toContain(`.asciidoc-preview-content .adoc-include-placeholder:${state}`);
  });
});

describe('the icons of admonitions', () => {
  it.each(['note', 'tip', 'important', 'warning', 'caution'])('has a picture for %s, with nothing to load from another site', (kind) => {
    const drawn = new RegExp(String.raw`\.icon-${kind}::before\s*\{[^}]*mask-image:\s*url\("(data:image/svg|/vendor/)`);
    for (const style of ['asciidocollab', 'asciidoctor', 'print'] as const) expect(previewPageCss(style, false)).toMatch(drawn);
    for (const style of ['asciidocollab', 'asciidoctor'] as const) {
      expect(composeExportCss({ style, theme: 'light' })).toMatch(new RegExp(String.raw`\.icon-${kind}::before\s*\{[^}]*mask-image:\s*url\("data:image/svg`));
    }
  });
});
