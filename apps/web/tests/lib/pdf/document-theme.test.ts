import { headerOf, missingThemeOf, themePathOf } from '@/lib/pdf/document-theme';
import { pdfOf } from './helpers/pdf-of';

const FILES = ['main.adoc', 'b-theme.yml', 'a-theme.yml', 'themes/corp-theme.yml', 'themes/print.yaml'];

describe('the theme of a document', () => {
  it.each([
    ['a file, from the root of the project', { 'pdf-theme': 'themes/corp-theme.yml' }, 'themes/corp-theme.yml'],
    ['a file, from the folder of the themes', { 'pdf-theme': 'corp-theme.yml', 'pdf-themesdir': 'themes' }, 'themes/corp-theme.yml'],
    ['a file with the other ending', { 'pdf-theme': 'print.yaml', 'pdf-themesdir': 'themes/' }, 'themes/print.yaml'],
    ['a name, in the folder of the themes', { 'pdf-theme': 'corp', 'pdf-themesdir': 'themes' }, 'themes/corp-theme.yml'],
    ['the folder as one of the document', { 'pdf-theme': 'corp', 'pdf-themesdir': '{docdir}/themes' }, 'themes/corp-theme.yml'],
    ['the folder of the document itself', { 'pdf-theme': 'b', 'pdf-themesdir': '{docdir}' }, 'b-theme.yml'],
    ['a file, in the folder of the document', { 'pdf-theme': '{docdir}/themes/corp-theme.yml' }, 'themes/corp-theme.yml'],
    ['the folder of the document, whatever the folder of the themes', { 'pdf-theme': '{docdir}/b-theme.yml', 'pdf-themesdir': 'themes' }, 'b-theme.yml'],
    ['nothing, so that the first one of the project counts', { 'pdf-theme': '' }, 'a-theme.yml'],
    ['a space, which is nothing as well', { 'pdf-theme': '  ' }, 'a-theme.yml'],
  ])('is found by %s', (_how, header, path) => {
    expect(themePathOf(new Map(Object.entries(header)), FILES)).toBe(path);
  });

  it.each([
    ['one that comes with the engine', { 'pdf-theme': 'default' }],
    ['one of the name of a file of the project, without a folder of themes', { 'pdf-theme': 'b' }],
    ['a file that the project does not have', { 'pdf-theme': 'gone-theme.yml' }],
    ['a file that is not in the folder of the themes', { 'pdf-theme': 'b-theme.yml', 'pdf-themesdir': 'themes' }],
    ['a name that is not in the folder of the themes', { 'pdf-theme': 'default', 'pdf-themesdir': 'themes' }],
    ['a file outside of the project', { 'pdf-theme': '../a-theme.yml' }],
    ['a file outside of the folder of the document', { 'pdf-theme': '{docdir}/../a-theme.yml' }],
    ['none, where the document wants none', {}],
  ])('takes no other file for %s', (_what, header) => {
    expect(themePathOf(new Map(Object.entries(header)), FILES)).toBeUndefined();
  });

  it('is none of those files that only have a name like one', () => {
    expect(themePathOf(new Map([['pdf-theme', '']]), ['theme.yml', 'themes.yaml', 'main.adoc'])).toBeUndefined();
  });

  it.each([
    ['= Book\n:pdf-theme: themes/corp-theme.yml\n', 'themes/corp-theme.yml'],
    ['= Book\n:pdf-theme: {docdir}/themes/corp-theme.yml\n', 'themes/corp-theme.yml'],
    ['= Book\n:pdf-themesdir: {docdir}/themes\n:pdf-theme: corp\n', 'themes/corp-theme.yml'],
    ['= Book\n:pdf-theme!:\n', undefined],
    ['= Book\n\n:pdf-theme: themes/corp-theme.yml\n', 'a-theme.yml'],
    ['= Book\nifdef::backend-html5[]\n:pdf-theme: b-theme.yml\nendif::[]\n', 'a-theme.yml'],
  ])('is what the header of the PDF says: %j', (main, path) => {
    expect(themePathOf(pdfOf({ 'main.adoc': main }).header, FILES)).toBe(path);
  });
});

describe('a theme that is not there', () => {
  it.each([
    ['a file that the project does not have', { 'pdf-theme': 'gone-theme.yml' }, 'gone-theme.yml'],
    ['a name that does not come with the engine', { 'pdf-theme': 'corp' }, 'corp'],
    ['a name that the folder of the themes does not have', { 'pdf-theme': 'default', 'pdf-themesdir': 'themes' }, 'default'],
    ['a file outside of the project', { 'pdf-theme': '../a-theme.yml' }, '../a-theme.yml'],
    ['none, for a file of the project', { 'pdf-theme': 'b-theme.yml' }, undefined],
    ['none, for one that comes with the engine', { 'pdf-theme': 'default-sans' }, undefined],
    ['none, where the document leaves the choice', { 'pdf-theme': '' }, undefined],
    ['none, where the document wants no theme', {}, undefined],
  ])('is %s', (_what, header, name) => {
    expect(missingThemeOf(new Map(Object.entries(header)), FILES)).toBe(name);
  });
});

describe('the settings of a project as a header', () => {
  it('are their values, without the mark of those a document can change', () => {
    expect([...headerOf(new Map([['product', 'Lamp@'], ['pdf-theme', 'default']]))]).toEqual([['pdf-theme', 'default'], ['product', 'Lamp']]);
    expect(headerOf(new Map()).get('pdf-theme')).toBe('');
  });
});
