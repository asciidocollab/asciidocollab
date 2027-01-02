import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { activeInlineFormats, toggleInlineFormat, toggleInlineFormatChange, type InlineFormat } from '@/lib/codemirror/asciidoc-inline-format';
import { asciidoc } from '@/lib/codemirror/asciidoc-language';

jest.mock('@codemirror/language', () => ({ ...jest.requireActual('@codemirror/language'), ensureSyntaxTree: jest.fn() }));

const { ensureSyntaxTree: readUpTo } = jest.requireActual<typeof import('@codemirror/language')>('@codemirror/language');

const BOOK_TITLE = '= A long book';

/** More text than an editor reads when it opens a document, with the title of a chapter at its end. */
const LONG_TEXT = `${BOOK_TITLE}\n\n${'Some plain text with a *bold* word in it.\n\n'.repeat(500)}== A chapter\n\n`;

/** A document that was just opened, with the cursor or selection marked by `‸` behind a long text. */
function openedFarDown(source: string): EditorState {
  const [before, selected, after] = source.split('‸').length === 3 ? source.split('‸') : [source.split('‸')[0], '', source.split('‸')[1]];
  const anchor = LONG_TEXT.length + before.length;
  return EditorState.create({
    doc: LONG_TEXT + before + selected + after,
    selection: { anchor, head: anchor + selected.length },
    extensions: [asciidoc()],
  });
}

function toggle(source: string, format: InlineFormat): string | null {
  const state = openedFarDown(source);
  const change = toggleInlineFormatChange(state, format);
  return change && state.update(change).state.sliceDoc(LONG_TEXT.length);
}

describe('a place that the editor has not read yet', () => {
  describe('when there is time to read it', () => {
    beforeEach(() => {
      jest.mocked(ensureSyntaxTree).mockReset().mockImplementation((state, upTo) => readUpTo(state, upTo, Number.MAX_SAFE_INTEGER));
    });

    test.each([
      ['bold', 'a *‸bold‸* c', 'a bold c'],
      ['superscript', 'x ^^a‸b^^ c', 'x ab c'],
      ['bold', 'a ‸word‸ c', 'a *word* c'],
    ] as const)('is read before %s is toggled in %j', (format, source, expected) => {
      expect(toggle(source, format)).toBe(expected);
    });

    test('keeps a role span that ends on a later line', () => {
      expect(toggle('a [.role]#one ‸two‸\nthree# b', 'highlight')).toBeNull();
    });

    test('is read no further than the line of the cursor', () => {
      const rows = '|one |two\n'.repeat(1000);
      const state = EditorState.create({ doc: `|===\n${rows}`, selection: { anchor: 6, head: 9 }, extensions: [asciidoc()] });
      expect(toggleInlineFormatChange(state, 'bold')).not.toBeNull();
      expect(Math.max(...jest.mocked(ensureSyntaxTree).mock.calls.map(([, upTo]) => upTo))).toBe(14);
    });

    test('keeps the names in a listing that goes on far below', () => {
      const source = `----\nimport x\n\ndef __in‸it__(self):\n${'    y = 1\n'.repeat(80)}----`;
      expect(toggle(source, 'italic')).toBe(source.replace('‸', '_italic_'));
    });

    test('has its styles', () => {
      expect([...activeInlineFormats(openedFarDown('a *bo‸ld* c'))]).toEqual(['bold']);
    });
  });

  describe('when there is no time to read it', () => {
    beforeEach(() => {
      jest.mocked(ensureSyntaxTree).mockReset().mockImplementation((state, upTo) =>
        (state.doc.line(1).text === BOOK_TITLE ? null : readUpTo(state, upTo, Number.MAX_SAFE_INTEGER)));
    });

    test.each([
      ['bold', 'a *‸bold‸* c', 'a bold c'],
      ['superscript', 'x ^^a‸b^^ c', 'x ab c'],
      ['bold', 'a ‸word‸ c', 'a *word* c'],
      ['italic', '* item\n* _w‸ord_ c\n* item', '* item\n* word c\n* item'],
      ['bold', '|===\n|a |link:x[a *b‸c*]\n|===', '|===\n|a |link:x[a bc]\n|==='],
    ] as const)('has its lines read alone before %s is toggled in %j', (format, source, expected) => {
      expect(toggle(source, format)).toBe(expected);
    });

    test('keeps a role span that ends on a later line', () => {
      expect(toggle('a [.role]#one ‸two‸\nthree# b', 'highlight')).toBeNull();
    });

    test.each([
      ['----'], ['....'], ['++++'], ['////'], ['```'],
    ])('loses a style right below a block between %s with an empty line in it', (fence) => {
      const block = `${fence}\ncd app\n\nnpm install <1>\n${fence}\n`;
      expect(toggle(`${block}<1> Installs *every‸thing*.`, 'bold')).toBe(`${block}<1> Installs everything.`);
    });

    test.each([
      ['a long listing', `----\n${'code\n'.repeat(60)}----\nPress *St‸art*.`],
      ['a table with indented rows', '|===\n|Name |Text\n\n  |one |a *wo‸rd* here\n|==='],
      ['the indented text of a term', 'term::\n\n  A *wo‸rd* here'],
      ['a description that a tab indents', 'term::\n\n\tA *wo‸rd* here'],
      ['a table whose columns are described above an empty line', '[cols="1,a"]\n|===\n|x |y\n\n|one |* a\n** Press **Sa‸ve** now\n|==='],
      ['a list of long items', `* some ${'long '.repeat(115)}item\n`.repeat(120) + `* a *wo‸rd* here\n${`* some ${'long '.repeat(115)}item\n`.repeat(20)}`],
      ['a section with a listing that shows a title', '== One\n\n----\na\n\nb\n----\nA *wo‸rd* here'],
      ...['----', '....', '++++', '////', '```'].map((fence): [string, string] => (
        [`a section with a title-like line between ${fence}`, `${fence}\n$ run\n== Setting up database ==\nok\n${fence}\n\nRun *ma‸ke* now.`]
      )),
      ['a table with a title in a cell', '[cols="1,a"]\n|===\n|x\n|\n== Inner\n\ntext\n\n|y |* a\n** b **c‸d** e\n|==='],
      ['a section with an underlined title', 'Title\n-----\n\n----\na\n\n== b\n----\n\nA *wo‸rd* here'],
    ])('loses the style in %s', (_what, source) => {
      expect(toggle(`\n== Section\n\n${source}\n`, 'bold')).toBe(`\n== Section\n\n${source.replaceAll(/(\*{1,2})(\S*)‸(\S*?)\1/g, '$2$3')}\n`);
    });

    test('keeps the names in a listing', () => {
      const source = '== Section\n\n----\nimport x\n\ndef __in‸it__(self):\n----';
      expect(toggle(source, 'italic')).toBe(source.replace('‸', '_italic_'));
    });

    describe('in a section that is too long to be read', () => {
      const LONG_SECTION = `== Section\n\n${'Some *bold* text, and more.\n\n'.repeat(2500)}`;

      test('loses the style around the cursor', () => {
        expect(toggle(`${LONG_SECTION}a *wo‸rd* c`, 'bold')).toBe(`${LONG_SECTION}a word c`);
      });

      test('loses a style below the end of a long listing', () => {
        const listing = `----\n${'code {\n\n  more\n}\n'.repeat(4000)}----\n`;
        expect(toggle(`${LONG_SECTION}${listing}Press *St‸art*.\n`, 'bold')).toBe(`${LONG_SECTION}${listing}Press Start.\n`);
      });

      test('loses a style in a long table whose columns are described above', () => {
        const table = `[cols="1,a"]\n|===\n${'|x |some words\n\n'.repeat(1000)}`;
        const row = '|y |* a\n** b **c‸d** e\n|===';
        expect(toggle(LONG_SECTION + table + row, 'bold')).toBe(LONG_SECTION + table + row.replace('**c‸d**', 'cd'));
      });

      test('loses a style at the end of a line that is longer than that', () => {
        const words = 'word '.repeat(11_000);
        expect(toggle(`== Section\n\n${words}*wo‸rd* c`, 'bold')).toBe(`== Section\n\n${words}word c`);
      });

      test('loses a style where no line is empty', () => {
        const items = '* an item\n'.repeat(7000);
        expect(toggle(`== Section\n\n${items}* a *wo‸rd* c`, 'bold')).toBe(`== Section\n\n${items}* a word c`);
      });

      test.each(['', '[source]\n', '.Title\n'])('keeps the names in a listing below %j', (above) => {
        const source = `${LONG_SECTION}----\na\n----\n\n${above}----\ndef __in‸it__(self):\n----`;
        expect(toggle(source, 'italic')).toBe(source.replace('‸', '_italic_'));
      });
    });

    test('gets plain marks around a selection that is too long to be read alone', () => {
      const words = 'word *bold* '.repeat(5000).trim();
      expect(toggle(`‸${words}‸`, 'italic')).toBe(`_${words}_`);
      expect(jest.mocked(ensureSyntaxTree).mock.calls.every(([state]) => state.doc.line(1).text === BOOK_TITLE)).toBe(true);
    });

    test('has no styles to show', () => {
      expect([...activeInlineFormats(openedFarDown('a *bo‸ld* c'))]).toEqual([]);
    });

    test('gets its marks with each press while somebody writes', () => {
      const view = new EditorView({ state: openedFarDown('a ‸word‸ c') });
      const text = (): string => view.state.sliceDoc(LONG_TEXT.length);
      for (const expected of ['a *word* cx', 'a word cxx', 'a *word* cxxx']) {
        view.dispatch({ changes: { from: view.state.doc.length, insert: 'x' } });
        expect(toggleInlineFormat('bold')(view)).toBe(true);
        expect(text()).toBe(expected);
      }
      view.destroy();
    });
  });

  test('loses its style in a book without chapters', () => {
    jest.mocked(ensureSyntaxTree).mockReset().mockReturnValueOnce(null).mockImplementation(readUpTo);
    const state = EditorState.create({ doc: `${BOOK_TITLE}\n\na *word* c`, selection: { anchor: BOOK_TITLE.length + 6 }, extensions: [asciidoc()] });
    const change = toggleInlineFormatChange(state, 'bold');
    expect(change && state.update(change).state.doc.toString()).toBe(`${BOOK_TITLE}\n\na word c`);
  });

  test('gets plain marks when its lines cannot be read either', () => {
    jest.mocked(ensureSyntaxTree).mockReset().mockReturnValue(null);
    expect(toggle('a ‸word‸ c', 'italic')).toBe('a _word_ c');
  });
});
