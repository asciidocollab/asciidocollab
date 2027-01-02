import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { activeInlineFormats, toggleInlineFormat, toggleInlineFormatChange, type InlineFormat } from '@/lib/codemirror/asciidoc-inline-format';
import { asciidoc } from '@/lib/codemirror/asciidoc-language';
import { editorNotices } from '@/lib/codemirror/editor-notice';

jest.mock('@codemirror/language', () => ({ ...jest.requireActual('@codemirror/language'), ensureSyntaxTree: jest.fn() }));

const { ensureSyntaxTree: readUpTo } = jest.requireActual<typeof import('@codemirror/language')>('@codemirror/language');

/** More text than an editor reads when it opens a document. */
const LONG_TEXT = 'Some plain text with a *bold* word in it.\n\n'.repeat(500);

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

    test('is read no further than to the next cell in a table without empty lines', () => {
      const rows = '|one |two\n'.repeat(500);
      const state = EditorState.create({ doc: `|===\n${rows}|===\n`, selection: { anchor: 6, head: 9 }, extensions: [asciidoc()] });
      expect(toggleInlineFormatChange(state, 'bold')).not.toBeNull();
      expect(Math.max(...jest.mocked(ensureSyntaxTree).mock.calls.map(([, upTo]) => upTo))).toBeLessThan(40);
    });

    test('has its styles', () => {
      expect([...activeInlineFormats(openedFarDown('a *bo‸ld* c'))]).toEqual(['bold']);
    });
  });

  describe('when there is no time to read it', () => {
    beforeEach(() => {
      jest.mocked(ensureSyntaxTree).mockReturnValue(null);
    });

    test('is left as it is', () => {
      expect(toggle('a *‸bold‸* c', 'bold')).toBeNull();
      expect(toggle('a ‸word‸ c', 'italic')).toBeNull();
    });

    test('says so, and keeps the key from any other command', () => {
      const state = EditorState.create({ doc: 'one two', selection: { anchor: 4, head: 7 }, extensions: [asciidoc(), editorNotices] });
      const view = new EditorView({ state });
      expect(toggleInlineFormat('italic')(view)).toBe(true);
      expect(view.state.doc.toString()).toBe('one two');
      expect(view.dom.querySelector('[role="status"]')?.textContent).toMatch(/still reading/);
      view.destroy();
    });

    test('has no known style', () => {
      expect([...activeInlineFormats(openedFarDown('a *bo‸ld* c'))]).toEqual([]);
    });
  });
});
