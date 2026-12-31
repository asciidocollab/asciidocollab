/* @jest-environment jsdom */
/** What the preview shows with the installed Asciidoctor itself, where the other tests of the worker put a stand-in. */
import { readStructure } from '@asciidocollab/asciidoc-core';
import { renderWithAsciidoctor } from '../helpers/render-with-asciidoctor';

const pageOf = (html: string): HTMLElement => new DOMParser().parseFromString(html, 'text/html').body;

/** What the marks of a footnote show, in order, with a question mark for each that leads to no footnote. */
const footnotesIn = (html: string): string[] =>
  [...pageOf(html).querySelectorAll('sup.footnote, sup.footnoteref')].map((mark) =>
    `${mark.textContent.replaceAll(/[[\]]/g, '')}${mark.classList.contains('red') ? '?' : ''}`);

const textOf = (html: string): string => pageOf(html).textContent.trim();

const FOOTNOTES: ReadonlyArray<readonly [string, string, readonly string[]]> = [
  ['a list', '* a footnote:x[Note]\n* b footnote:x[]\n* c footnote:x[]', ['1', '1', '1']],
  ['a list in a list', '* a footnote:x[Note]\n** b footnote:x[]\n*** c footnote:x[]', ['1', '1', '1']],
  ['a description list', 'a:: b footnote:x[Note]\nc:: d footnote:x[]', ['1', '1']],
  ['a table', '|===\n|a footnote:x[Note] |b footnote:x[]\n|===', ['1', '1']],
  ['a cell with blocks', '|===\na|\n* a footnote:x[Note]\n* b footnote:x[]\n|===', ['1', '1']],
  ['two notes, used in turn', '* a footnote:x[X] footnote:y[Y]\n* b footnote:y[] footnote:x[]', ['1', '2', '2', '1']],
  ['a use above the note, which Asciidoctor finds nothing for', '* a footnote:x[]\n* b footnote:x[Note]\n* c footnote:x[]', ['x?', '1', '1']],
  ['paragraphs', 'a footnote:x[Note]\n\nb footnote:x[]', ['1', '1']],
  ['a list above a paragraph', '* a footnote:x[Note]\n* b footnote:x[]\n\nc footnote:x[] footnote:[Other]', ['1', '1', '1', '2']],
  ['no footnote', '* a\n* b', []],
];

const LEVEL_OFFSETS: ReadonlyArray<readonly [string, number]> = [
  [':leveloffset: +', 2], [':leveloffset: -', 2], [':leveloffset: +x', 2], [':leveloffset: x', 2], [':leveloffset: +1', 3],
  [':leveloffset: 1\n:leveloffset: +', 3], [':leveloffset: 1\n:leveloffset: x', 2],
];

const ROLE = '[.lead]\n= Doc\n\ntext';

describe('the preview with the installed Asciidoctor', () => {
  let footnotes: string[];
  let headings: string[];
  let role: string;
  let version: string;
  beforeAll(() => {
    const answers = renderWithAsciidoctor([
      ...FOOTNOTES.map(([, content]) => ({ content })),
      ...LEVEL_OFFSETS.map(([entries]) => ({ content: `${entries}\n\n== Title` })),
      { content: ROLE },
      { content: '{asciidoctor-version}' },
    ]);
    footnotes = answers.splice(0, FOOTNOTES.length);
    headings = answers.splice(0, LEVEL_OFFSETS.length);
    [role, version] = answers;
  }, 60_000);

  it.each(FOOTNOTES.map(([where, , numbers], index) => ({ where, numbers, index })))('numbers the footnotes in $where', ({ numbers, index }) => {
    expect(footnotesIn(footnotes[index])).toEqual(numbers);
    expect(footnotes[index]).not.toContain('\u{1}');
    expect(footnotes[index]).not.toContain('fn:');
  });

  it.each(LEVEL_OFFSETS.map(([entries, level], index) => ({ entries, level, index })))('ends and shows a heading of level $level below $entries', ({ level, index }) => {
    expect(headings[index]).toMatch(new RegExp(`<h${level} id="_title"[^>]*>Title</h${level}>`));
  });

  it('tells where a document title with a role stands', () => {
    expect(role).toContain('<h1 data-source-line="2" class="lead">Doc</h1>');
  });

  it('is the version that conditions are decided for outside it too', () => {
    const { attributes } = readStructure('', { file: 'main.adoc', resolveInclude: () => 'missing' });
    expect(attributes.get('asciidoctor-version')).toBe(textOf(version));
  });
});
