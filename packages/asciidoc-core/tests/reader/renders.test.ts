import { differsByRender, isSetByRender } from '../../src/reader';

describe('the attributes of the renders', () => {
  it('are those a document has that says nothing', () => {
    expect(['backend-pdf', 'basebackend-html', 'doctype', 'safe-mode-name', 'figure-caption'].map((name) => isSetByRender(name))).toEqual([true, true, true, true, true]);
    expect(isSetByRender('product')).toBe(false);
  });

  it('differ between the page and the PDF by the format, the type of the document and how its title is shown', () => {
    expect(['backend', 'BACKEND-PDF', 'backend-epub3', 'basebackend-html-doctype-book', 'doctype-book', 'filetype', 'embedded', 'showtitle', 'notitle'].filter((name) => !differsByRender(name))).toEqual([]);
    expect(['basebackend', 'safe-mode-name', 'figure-caption', 'product', 'doctypes'].filter((name) => differsByRender(name))).toEqual([]);
  });
});
