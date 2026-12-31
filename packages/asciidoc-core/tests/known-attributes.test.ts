import { hasMeaningOfItsOwn } from '../src';

describe('hasMeaningOfItsOwn', () => {
  it.each([
    'toc', 'sectnums', 'TOC', 'hide-uri-scheme', 'cellbgcolor', 'caption', 'nbsp', 'per-chapter-toc', 'bibtex-file',
    'table-caption', 'hardbreaks-option', 'section-refsig', 'pdf-theme', 'backend-html5', 'basebackend-html-doctype-book', 'doctype-book', 'filetype-pdf', 'safe-mode-safe', 'author_2',
  ])('is true for %s, which the page or the PDF depends on', (name) => {
    expect(hasMeaningOfItsOwn(name)).toBe(true);
  });

  it.each(['web', 'product', 'alt', 'width', 'version', 'name', 'toc-', 'my-toc', 'author_x', 'constructor'])('is false for %s, which only its document gives a meaning', (name) => {
    expect(hasMeaningOfItsOwn(name)).toBe(false);
  });
});
