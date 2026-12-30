/** Asciidoctor obeys `:compat-mode:` in the header of a document and ignores it everywhere below. */
import { titlesOf } from '../reader/reading';
import { attributeEntryLineRanges, buildIncludeGraphWithInheritance, extractOwnAttributes, resolveRenderedAttributeScopesAt } from '../../src';

const isSetBy = (text: string): boolean => extractOwnAttributes(text).has('compat-mode');

const files = (main: string): Record<string, string> => ({ 'main.adoc': main, 'part.adoc': ':compat-mode:\n', 'last.adoc': '== Last\n' });
const walkOf = (main: string) => ({
  rootFileId: 'main.adoc', readContent: (id: string) => files(main)[id] ?? null, resolveInclude: (_from: string, target: string) => target,
});

describe('an entry for compat-mode', () => {
  test.each([
    ['without a title', ':compat-mode:'],
    ['below blank lines without a title', '\n\n:compat-mode:'],
    ['under the title', '= Doc\n:compat-mode:'],
    ['under the author', '= Doc\nAna\n:compat-mode:'],
    ['under the revision', '= Doc\nAna\nv1\n:compat-mode:'],
    ['under a comment', '= Doc\n// note\n:compat-mode:'],
    ['under an entry over two lines', '= Doc\n:a: b \\\nc\n:compat-mode:'],
    ['below a title with an id above', '[[top]]\n= Doc\n:compat-mode:'],
    ['in a condition on its line', '= Doc\nifndef::nope[:compat-mode:]'],
  ])('counts in the header, %s', (_where, text) => {
    expect(isSetBy(text)).toBe(true);
  });

  test.each([
    ['below a blank line', '= Doc\n\n:compat-mode:'],
    ['written in capitals', '= Doc\n\n:Compat-Mode:'],
    ['below a third line under the title', '= Doc\nAna\nv1\nx\n\n:compat-mode:'],
    ['below an entry over two lines and a blank one', '= Doc\n:a: b \\\nc\n\n:compat-mode:'],
    ['below text', 'Text\n\n:compat-mode:'],
    ['below a title with a style above, which is a section', '[abstract]\n= Doc\n:compat-mode:'],
    ['below an underlined title with a style above', '[abstract]\nDoc\n===\n\n:compat-mode:'],
    ['in a condition on its line', '= Doc\n\nifndef::nope[:compat-mode:]'],
  ])('counts nowhere else, %s', (_where, text) => {
    expect(isSetBy(text)).toBe(false);
  });

  test.each([
    ['the title of the document', '= Doc {set:compat-mode:}', true],
    ['the author', '= Doc\nAna {set:compat-mode:}', true],
    ['the title of a section', '= Doc\n\n== One {set:compat-mode:}', false],
    ['a paragraph', 'Text {set:Compat-Mode:}', false],
  ])('is as good as an assignment in %s', (_where, text, isSet) => {
    expect(isSetBy(text)).toBe(isSet);
  });

  describe('in an included file', () => {
    const IF_SET = 'ifdef::compat-mode[]\n:leveloffset: +1\nendif::[]\n\ninclude::last.adoc[]\n';

    test.each([
      ['below the title counts', '= Doc\ninclude::part.adoc[]\n\n', true],
      ['at the top of the document counts', 'include::part.adoc[]\n\n= Doc\n\n', true],
      ['below the header does not', '= Doc\n\ninclude::part.adoc[]\n\n', false],
      ['with an option below the header does not', '= Doc\n\ninclude::part.adoc[leveloffset=+0]\n\n', false],
      ['below another include does not', '= Doc\n\ninclude::none.adoc[]\ninclude::part.adoc[]\n\n', false],
    ])('%s', (_where, above, isSet) => {
      const main = above + IF_SET;
      expect(titlesOf(main, { files: files(main) })).toContain(`section ${isSet ? 2 : 1} Last`);
      const { inheritedAttributes } = buildIncludeGraphWithInheritance('main.adoc', walkOf(main).readContent, walkOf(main).resolveInclude);
      expect(inheritedAttributes.get('last.adoc')?.has('compat-mode')).toBe(isSet);
      const [scope] = resolveRenderedAttributeScopesAt(main, [main.length], { includes: { fileId: 'main.adoc', ...walkOf(main) } });
      expect(scope.has('compat-mode')).toBe(isSet);
    });
  });

  test('unsets nothing in the body either', () => {
    expect(isSetBy('= Doc\n:compat-mode:\n\n:compat-mode!:')).toBe(true);
    expect(isSetBy('= Doc\n:compat-mode:\n:compat-mode!:')).toBe(false);
  });

  test('is still no text to check the spelling of', () => {
    expect(attributeEntryLineRanges('= Doc\n\n:compat-mode:')).toHaveLength(1);
  });

  test('leaves the other attributes to the body', () => {
    expect([...extractOwnAttributes('= Doc\n\n:compat-mode:\n:other: x').keys()]).toEqual(['other']);
  });
});
