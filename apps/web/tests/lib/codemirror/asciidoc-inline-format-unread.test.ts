import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { activeInlineFormats, toggleInlineFormatChange, type InlineFormat } from '@/lib/codemirror/asciidoc-inline-format';
import { asciidoc } from '@/lib/codemirror/asciidoc-language';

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
      jest.mocked(ensureSyntaxTree).mockImplementation((state, upTo) => readUpTo(state, upTo, Number.MAX_SAFE_INTEGER));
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

    test('has no known style', () => {
      expect([...activeInlineFormats(openedFarDown('a *bo‸ld* c'))]).toEqual([]);
    });
  });
});
