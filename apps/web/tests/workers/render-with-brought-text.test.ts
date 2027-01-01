/** What the installed Asciidoctor itself shows of text that a document brings in from elsewhere in it. */
import { LONG } from '@/workers/brought-text';
import { MAX_BROUGHT_TEXT, MAX_BROUGHT_TEXT_IN_EXPORT } from '@/workers/render-protocol';
import { answersOfAsciidoctor, renderWithAsciidoctor } from '../helpers/render-with-asciidoctor';

// For the limits alone: the documents are rendered in a process of their own.
jest.mock('asciidoctor', () => ({ __esModule: true, ...jest.requireActual<object>('../helpers/engine-classes') }));

const PICTURE = `data:image/png;base64,${'A'.repeat(100_000)}`;
const HALF = 'x'.repeat(MAX_BROUGHT_TEXT / 2 - 500);
/** Of these, some take the room that is left. */
const LINE = 'y'.repeat(LONG + 1);
/** Longer than what always comes in. */
const WORDS = 'word '.repeat(LONG / 4).trim();
const ABOVE = `:half: ${HALF}\n:line: ${LINE}\n:words: ${WORDS}\n:short: short\n:note-caption: ${WORDS}\n\n`;
const BELOW = `[#here]\n== ${WORDS} {short}\n\n{words}\n\nNOTE: Note.\n\n<<here>>\n\n|===\na|{words}\n|===`;

const textOf = (html: string): string => html.replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim();

/** Texts whose passthroughs hold others, and what is shown. */
const PASSTHROUGHS: ReadonlyArray<readonly [string, string, string]> = [
  ['plus signs around a macro', '+a+ `+b pass:[c]+` pass:q[*d*]', 'a b c d'],
  ['a footnote', 'a footnote:[b pass:[c] +d+] pass:[e]', 'a [ 1 ] e 1 . b c d'],
];

describe('the preview with the installed Asciidoctor', () => {
  let shown: string[];
  let picture: string;
  let full: string;
  let withRoom: string;
  beforeAll(() => {
    const answers = renderWithAsciidoctor([
      ...PASSTHROUGHS.map(([, content]) => ({ content })),
      { content: `:logo: ${PICTURE}\n:same: {logo}\n\nimage::{logo}[]\n\nimage:{same}[]` },
      { content: `${ABOVE}{half}{half}${'{line}'.repeat(20)}\n\n${BELOW}` },
      { content: ABOVE + BELOW },
    ]);
    shown = answers.splice(0, PASSTHROUGHS.length);
    [picture, full, withRoom] = answers;
  }, 60_000);

  it.each(PASSTHROUGHS.map(([how, , text], index) => ({ how, text, index })))('shows a passthrough within another: $how', ({ text, index }) => {
    expect(textOf(shown[index])).toBe(text);
  });

  it('shows a picture that is written out in an attribute whole', () => {
    expect(picture.split(`src="${PICTURE}"`)).toHaveLength(3);
  });

  it('shows all that a document brings in while there is room', () => {
    expect(textOf(withRoom)).toBe(`${WORDS} short ${WORDS} ${WORDS} Note. ${WORDS} short ${WORDS}`);
  });

  it('shows all of a long document in an export', () => {
    const content = `${ABOVE}{half}{half}${'{line}'.repeat(20)}\n\n${BELOW}`;
    const [{ html, textLeftOut }] = answersOfAsciidoctor([{ content, maxBroughtText: MAX_BROUGHT_TEXT_IN_EXPORT }]);
    const [, after] = String(html).split(HALF + HALF);
    expect(textOf(after)).toBe(`${LINE.repeat(20)} ${WORDS} short ${WORDS} ${WORDS} Note. ${WORDS} short ${WORDS}`);
    expect(textLeftOut).toBe(false);
  });

  it('shows the values of an export whole that are longer together than what conditions and paths can use', () => {
    const pictures = Array.from({ length: 50 }, (_, index) => `:picture-${index}: ${PICTURE}${index}`).join('\n');
    const content = `${pictures}\n:name: Ada\n:who: {name} {name}\n\nimage::{picture-49}[]\n\n{who}\n\ninclude::part.adoc[]`;
    const files = { 'main.adoc': content, 'part.adoc': ':who: {name} and {who}\n\n{who}' };
    const [{ html, textLeftOut }] = answersOfAsciidoctor([
      { content, files, openFileId: 'main.adoc', showIncludes: true, maxBroughtText: MAX_BROUGHT_TEXT_IN_EXPORT },
    ]);
    expect(html).toContain(`src="${PICTURE}49"`);
    expect(textOf(String(html))).toBe('Ada Ada Ada and Ada Ada');
    expect(textLeftOut).toBe(false);
  });

  it('hands out the whole title and authors of a document that has no room left', () => {
    const [{ details, textLeftOut }] = answersOfAsciidoctor([{ content: `= ${WORDS}\n:authors: ${WORDS}\n${ABOVE}{half}{half}${'{line}'.repeat(20)}` }]);
    expect({ details, textLeftOut }).toMatchObject({ details: { title: WORDS, author: WORDS }, textLeftOut: true });
  });

  it('shows all the text of the author behind the limit, and names in place of long values and titles', () => {
    const [, after] = full.split(HALF + HALF);
    // Asciidoctor reads captions and the cells of tables before it shows any text.
    expect(textOf(after).replace(/^(?:y{101})+(?:\{line\})+ /, '')).toBe(`${WORDS} short {words} ${WORDS} Note. [here] ${WORDS}`);
  });
});
