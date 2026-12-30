import { buildProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import { inOneGo } from '@/lib/steps';

/** The numbers of the lines of a text that the preview leaves out. */
function leftOut(text: string): number[] {
  const { book } = buildProjectSymbolIndex('main.adoc', () => text, () => null, 'main.adoc');
  return [...inOneGo(book.linesInSteps('main.adoc', text)).leftOut];
}

test.each([
  ['is decided by what the file has set above it, not below', 'ifndef::draft[]\nshown\nendif::[]\n\n:draft:\nifndef::draft[]\nskipped\nendif::[]\n', [7]],
  ['knows no entry that goes on with the text of a region', 'ifndef::draft[]\nshown\nendif::[]\n:draft:\nifndef::draft[]\nshown\nendif::[]\n', []],
  ['sets nothing where it is left out', 'ifdef::never[]\n:flag:\nendif::[]\nifdef::flag[]\nskipped\nendif::[]\n', [2, 5]],
  ['knows no assignment of compat-mode below the header', '= Doc\n\n== One {set:compat-mode:}\n\n\nifdef::compat-mode,flag[]\nheld\nendif::[]\n', [7]],
  ['knows one in the title of the document', '= Doc {set:compat-mode:}\n\n\n\n\nifdef::compat-mode,flag[]\nheld\nendif::[]\n', []],
  ['knows none in a paragraph without markup', '= Doc\n\n[subs=quotes]\n{set:flag:}\n\nifdef::compat-mode,flag[]\nheld\nendif::[]\n', [7]],
  ['knows no entry in a listing', '----\n:flag:\n----\nifdef::flag[]\nskipped\nendif::[]\nshown\n', [5]],
  ['knows no entry in the middle of a paragraph, where it is text', 'Intro\n\nText\n:flag:\n\nifdef::flag[]\nskipped\nendif::[]\n', [7]],
  ['knows what a condition on one line sets', 'ifndef::draft[:draft:]\nifndef::draft[:final:]\nifdef::draft[]\nshown\nendif::[]\nifdef::final[]\nskipped\nendif::[]\n', [2, 7]],
  ['is one in a listing too', '----\nifdef::backend-pdf[]\npdf only\nendif::[]\nboth\n----\n', [3]],
  ['is none in a comment block', '////\nifdef::nope[]\n////\nshown\n', []],
  ['is left out without its directives', 'ifdef::x[]\nbody\nendif::[]\n', [2]],
  ['knows the doctype the file sets', ':doctype: book\nifdef::doctype-article[]\nskipped\nendif::[]\n', [3]],
  [
    'opens no listing where it is left out',
    'ifdef::x[]\n----\nendif::[]\nifndef::x[]\n....\nendif::[]\n:code:\n....\n:flag:\nifndef::flag[]\nskipped\nendif::[]\nifndef::code[]\nshown\nendif::[]\n',
    [2, 11],
  ],
  ['switches a comment block off', 'ifdef::x[]\n////\nendif::[]\nshown\nifdef::x[]\n////\nendif::[]\nshown\n', [2, 6]],
  ['switches a comment block on, whose directives are not read', ':x:\nifdef::x[]\n////\nendif::[]\nshown\nifdef::x[]\n////\nendif::[]\nshown\n', []],
])('a region of a condition %s', (_label, text, expected) => {
  expect(leftOut(text)).toEqual(expected);
});
