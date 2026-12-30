import { buildProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import { inOneGo } from '@/lib/steps';

interface Surroundings {
  /** Text by name. */
  readonly files?: Readonly<Record<string, string>>;
  /** What the project sets. */
  readonly attributes?: Readonly<Record<string, string>>;
}

/** What Asciidoctor makes of forms that are easily read wrong: the titles, each as `level title`. None of them has a cross reference. */
const FORMS: ReadonlyArray<readonly [name: string, text: string, surroundings: Surroundings, titles: readonly string[]]> = [
  ['a fence of tildes', '~~~~\n[source]\nusage::\n~~~~\n[listing]\n== Not\n', {}, ['1 Not']],
  ['a value that goes on with a plus sign', '[source]\n:w: a +\nb\n[quote]\n== H3\n', {}, ['1 H3']],
  ['a quote style with nothing below it', '• odd\n[quote]\n\n= Part\n', {}, ['0 Part']],
  ['an underline below a list item', '["source",yaml]\nName::\n\n[discrete]\n* Linux\n-------\n', {}, []],
  ['an empty style', '[stem]\n[""]\n= H1\n', {}, ['0 H1']],
  ['compatibility switched off below an underlined title', 'Doc\n===\n\n:compat-mode!:\n\nifdef::compat-mode[]\n== In\nendif::[]\n\n== After\n', {}, ['0 Doc', '1 In', '1 After']],
  ['compatibility switched on below the header', '= Doc\n\ntext\n\n:compat-mode:\n\nifdef::compat-mode[]\n== In\nendif::[]\n\n== After\n', {}, ['0 Doc', '1 After']],
  ['an attribute set in a passthrough', '= Doc\n\n[subs=attributes]\npass:[{set:x:1}]\n\n{x}\n', {}, ['0 Doc']],
  ['an attribute set in the line of the author', '= Doc\npass:[{set:x:1}] <<a>>\n\n{x}\n', {}, ['0 Doc']],
  ['a style at the end of an included file', 'include::p.adoc[]\n= Part\n', { files: { 'p.adoc': 'x\n\n[preface]\n' } }, ['1 Part']],
  ['the same in a book', ':doctype: book\n\ninclude::p.adoc[]\n= Part\n', { files: { 'p.adoc': 'x\n\n[preface]\n' } }, ['1 Part']],
  ['an include that has no such lines', '[verse]\n* st\ninclude::p.adoc[lines=7..8]\n----\n\n== Below\n', { files: { 'p.adoc': 'a\nb\n' } }, ['1 * st', '1 Below']],
  ['a style above an include', '[source,sql]\na::b [x]\ninclude::chapter.adoc[]\n____\n\n== Below\n', { files: { 'chapter.adoc': 'text\n' } }, ['1 Below']],
  ['a style above an included title', '[source,sql]\na::b [x]\ninclude::chapter.adoc[]\n____\n\n== Below\n', { files: { 'chapter.adoc': '== Child\n\ntext\n' } }, []],
  ['an underline below an item in a term', '• odd\n["source",yaml]\nInstall::\n\n* Linux\n-------\n', {}, []],
  ['the same below a fence of tildes', '~~~~\n["source",yaml]\nInstall::\n\n* Linux\n-------\n', {}, []],
  ['the same below a byte order mark', '\u{FEFF}=====\n["source",yaml]\nInstall::\n\n* Linux\n-------\n', {}, []],
  ['a style in a list item', 'Usage:: How to\n\n[source]\n* step\n[colophon]\n== Colophon\n', {}, ['1 Colophon']],
  ['an include with some lines missing', '[listing]\ninclude::short.adoc[lines=1;3..4]\n* item <<intro>>\n', { files: { 'short.adoc': 'one\ntwo\n' } }, []],
  ['an anchor below an appendix', '[appendix]\n= Appendix\nTwo\n----\n[[note]]\n', {}, ['1 Appendix', '1 Two']],
  ['a comparison with a character of two units', 'ifeval::[1👍 == 1]\n[[note]]\n', {}, []],
  ['a directive with a wide blank behind it', 'ifeval::[1 == 1]\u{3000}\n[[note]]\ntext\n', {}, []],
  ['substitutions named by an attribute that is not set', '[subs="{x}"]\nSee <<a>>.\n', {}, []],
  ['attributes named by one that is not set', '[{x}]\n  See <<a>>.\n', {}, []],
  ['a fence in the place of the author', '= Doc\n----\n:doctype: book\n----\n\n[abstract]\n=== Short\n', {}, ['0 Doc', '1 Short']],
  ['a man page that becomes a book', '= cmd(1)\n:doctype: manpage\n\n:doctype: book\n\n== Name\n\ncmd - does\n\n== A\n\n[abstract]\n=== Short\n', {}, ['0 cmd(1)', '1 Name', '1 A', '1 Short']],
  ['an attribute set in the purpose of a man page', '= cmd(1)\n:doctype: manpage\n\n== Name\n\ncmd - does {set:compat-mode:}\n\nifdef::compat-mode[]\n:leveloffset: +1\nendif::[]\n\n== After\n', {}, ['0 cmd(1)', '1 Name', '2 After']],
  ['an attribute set above the name of a man page', '= cmd(1)\n:doctype: manpage\n\n:compat-mode:\n\n== Name\n\ncmd - does\n\nifdef::compat-mode[]\n:leveloffset: +1\nendif::[]\n\n== After\n', {}, ['0 cmd(1)', '1 Name', '2 After']],
  ['a single return above a condition', ':a: 1\ninclude::p.adoc[]\n== Z\n', { files: { 'p.adoc': '[subs=quotes]\nx\rifdef::a[]\n:leveloffset: +1\n' } }, []],
  ['a part of a file included twice', '\ninclude::p.adoc[lines=2..]\ninclude::p.adoc[lines=2..]\n\n== Z\n', { files: { 'p.adoc': '== D\nx\n:leveloffset: +1\n' } }, ['1 Z']],
  ['an included style in the place of the author', '= Doc\ninclude::p.adoc[]\n\n== Z\n', { files: { 'p.adoc': '[subs=quotes]\ntext\n:leveloffset: +1\n' } }, ['0 Doc', '2 Z']],
  ['an attribute set in the first title of a man page', '= cmd(1)\n:doctype: manpage\n\n== Name {set:compat-mode:}\n\ncmd - does\n\nifdef::compat-mode[]\n:leveloffset: +1\nendif::[]\n\n== After\n', {}, ['0 cmd(1)', '1 Name', '2 After']],
  ['a man page without a purpose', ":doctype: manpage\n== H0 [[a90]]\n''''\n- [ ] oq00\nb ::\n", {}, ['1 H0']],
  ['a level offset that takes the place of another one', ':leveloffset: 2\n\ninclude::c.adoc[leveloffset=1]\n', { files: { 'c.adoc': '== C\n' } }, ['2 C']],
  ['a level offset below that of the project', 'include::c.adoc[leveloffset=+1]\n', { files: { 'c.adoc': '== C\n' }, attributes: { leveloffset: '1' } }, ['3 C']],
  ['a level offset from an attribute', ':lo: +1\n\ninclude::c.adoc[leveloffset={lo}]\n', { files: { 'c.adoc': '== C\n' } }, ['2 C']],
];

describe('a rare form', () => {
  it.each(FORMS)('has the titles Asciidoctor gives it in the editor and in its outline: %s', (_, text, { files = {}, attributes = {} }, titles) => {
    const texts: Readonly<Record<string, string>> = { ...files, 'main.adoc': text };
    const { book } = buildProjectSymbolIndex(
      'main.adoc', (file) => texts[file] ?? null, (_from, target) => (texts[target] === undefined ? null : target), 'main.adoc', (file) => file, () => new Map(Object.entries(attributes)),
    );
    const own = inOneGo(book.linesInSteps('main.adoc', text)).titles.filter(({ isShown }) => isShown).map(({ level, title }) => `${level} ${title}`);
    const outline = (book.outline('main.adoc', text) ?? []).map((entry) => `${entry.level} ${entry.title}`);
    // A title that comes from an included file stands in the outline of the document alone.
    expect({ outline, own }).toEqual({ outline: titles, own: titles.filter((title) => text.includes(title.slice(2))) });
    expect(inOneGo(book.deadLinksInSteps('main.adoc', text, () => false)).links).toEqual([]);
  });
});
