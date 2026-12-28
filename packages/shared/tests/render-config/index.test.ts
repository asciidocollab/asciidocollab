import {
  isThemeFilePath,
  resolveThemePath,
  themeFilePaths,
  THEME_FILENAME_CONVENTION,
} from '../../src/render-config';

// Covers the render-config barrel re-export itself (its value getters), not just the sub-modules
// directly — otherwise the barrel's re-exported runtime bindings register as uncovered functions.
// It also earns its keep as a surface check: every consumer outside this package reaches these names
// through the barrel, so a re-export dropped during a refactor breaks them and nothing else.
describe('render-config barrel re-exports', () => {
  it('re-exports the theme-path rules that live in the asciidoc-core leaf', () => {
    // These are re-exported from another package rather than defined here, which is exactly the kind
    // of indirection a refactor drops silently.
    expect(THEME_FILENAME_CONVENTION).toBe('*-theme.yml');
    expect(isThemeFilePath('branding/corporate-theme.yml')).toBe(true);
    expect(isThemeFilePath('branding/notes.yml')).toBe(false);
    expect(themeFilePaths(['b-theme.yml', 'readme.adoc', 'a-theme.yml'])).toEqual([
      'a-theme.yml',
      'b-theme.yml',
    ]);
    expect(resolveThemePath(undefined, ['b-theme.yml', 'a-theme.yml'])).toBe('a-theme.yml');
    expect(resolveThemePath('b-theme.yml', ['a-theme.yml'])).toBe('b-theme.yml');
  });
});
