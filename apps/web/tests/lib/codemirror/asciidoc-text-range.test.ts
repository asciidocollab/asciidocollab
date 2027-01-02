import { textAround } from '@/lib/codemirror/asciidoc-text-range';
import { asciidocState } from './helpers/asciidoc-test-language';

/** The text around the cursor or selection marked by `‸`. */
function around(source: string): string | null {
  const state = asciidocState(source);
  const text = textAround(state, state.selection.main);
  return text && state.sliceDoc(text.from, text.to);
}

describe('textAround', () => {
  test.each([
    ['a paragraph', 'one\n\ntwo ‸\nthree\n\nfour', 'two \nthree'],
    ['the start of a paragraph', '‸one two', 'one two'],
    ['the end of the document', 'one\n\ntwo‸', 'two'],
    ['a section title', '== .NET ‸Core\n\ntext', '.NET Core'],
    ['a title with an underline', 'The ‸title\n=========', 'The title'],
    ['a block title', '.1. The ‸title\ntext', '1. The title'],
    ['a list item', '* one\n** .git‸ignore\nmore\n* three', '.gitignore\nmore'],
    ['a numbered item', 'a. one‸', 'one'],
    ['a checklist item', '* [x] one‸', 'one'],
    ['a callout', '<1> one‸', 'one'],
    ['a paragraph attached to an item', '* one\n+\ntwo ‸three\n\nfour', 'two three'],
    ['a block attached to an item', '* one\n+\n====\ntwo ‸three\n====', 'two three'],
    ['an admonition', 'NOTE: keep ‸it', 'keep it'],
    ['a quoted paragraph', '> one ‸two', 'one two'],
    ['a term', 'the ‸term:: the text', 'the term'],
    ['the text of a term', 'the term:: the ‸text', 'the text'],
    ['a table cell', '|===\n|.on‸e |two\n|===', '.one'],
    ['a later paragraph of a cell', '|===\n|one\n\ntwo ‸three\n|===', 'two three'],
    ['a block in a cell', '|===\na|* one ‸two\n|===', 'one two'],
    ['a quoted cell of delimited data', ',===\n"one, ‸two",three\n,===', 'one, two'],
    ['a block in a quoted AsciiDoc cell of delimited data', '[cols="1,a"]\n,===\nx,"* one\n** two ‸three"\n,===', 'two three'],
    ['an AsciiDoc cell of delimited data', '[cols="1,a"]\n,===\nx,one ‸two\n,===', 'one two'],
    ['the author line', '= Guide\nJane ‸Doe\n\ntext', 'Jane Doe'],
    ['the revision line', '= Guide\nJane Doe\nv1, ‸draft\n\ntext', 'v1, draft'],
    ['two cells', '|===\n|on‸e |two‸ |three\n|===', 'one |two'],
    ['a line before a comment', 'one ‸two\n// three\nfour', 'one two'],
  ])('finds %s', (_what, source, text) => {
    expect(around(source)).toBe(text);
  });

  test.each([
    ['a marker', '‸* one'],
    ['a comment', 'one\n// two ‸three\nfour'],
    ['an attribute', ':name: ‸value'],
    ['an empty cell of delimited data', ',===\na,‸,b\n,==='],
    ['an empty line', 'one\n\n‸\n\ntwo'],
  ])('finds no text in %s', (_what, source) => {
    expect(around(source)).toBeNull();
  });
});
