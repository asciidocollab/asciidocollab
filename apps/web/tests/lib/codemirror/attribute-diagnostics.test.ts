import { inOneGo } from '@/lib/steps';
import { openFileDiagnosticsInSteps } from '@/lib/codemirror/asciidoc-diagnostics';
import { computeDiagnostics, indexOf } from './helpers/index-of';

const CODES = new Set(['undefined-attribute', 'attribute-without-effect']);

/** What is said of the attributes in a file of a project, each as `SEVERITY TEXT: MESSAGE`. */
function saidOf(files: Record<string, string>, file: string, renderOptions?: ReadonlyMap<string, string>): string[] {
  const index = indexOf('book.adoc', (name) => files[name] ?? null, (_, target) => (target.startsWith('gone') ? null : target), file, () => null, renderOptions);
  return computeDiagnostics(index, file, files[file])
    .filter(({ code }) => CODES.has(code))
    .map(({ severity, message, range }) => `${severity} ${files[file].slice(range.from, range.to)}: ${message}`);
}

const saidOfText = (content: string): string[] => saidOf({ 'book.adoc': content }, 'book.adoc');

/** What is said of a text before the project is known. */
const saidWithoutProject = (content: string): string[] => inOneGo(openFileDiagnosticsInSteps(content)).map(({ message }) => message);

/** Some lines that a condition stands around. */
const within = (opening: string, text: string): string => `${opening}\n${text}\nendif::[]\n`;

describe('a reference without a value', () => {
  test.each<[string, string, string[]]>([
    ['that nothing sets', 'Use {nope}.\n', ['warning {nope}: Undefined attribute: nope']],
    ['that is set further down', 'Buy {product}.\n\n:product: Desk\n\nBuy {product}.\n', ['warning {product}: "product" has no value here: it is set further down, in line 3.']],
    ['on the line where it is set', '{product} {set:product:Desk}\n', ['warning {product}: "product" has no value here: it is set further down, in line 1.']],
    ['that was unset above', '= Book\n:product: Desk\n\n:product!:\n\nBuy {Product}.\n', ['warning {Product}: "Product" has no value here, although line 2 sets it.']],
    ['that only a cell of a table has', '|===\na|\n:product: Desk\n\n{product}\n|===\n\nBuy {product}.\n', ['warning {product}: "product" has no value here, although line 3 sets it.']],
    ['that is set under a condition', 'ifdef::print[]\n:edition: 2\nendif::[]\n\nNew in {edition}.\n', ['info {edition}: "edition" has no value here: line 2 sets it if "print" is set.']],
    ['that is set below under a condition', 'New in {edition}.\n\nifdef::print[]\n:edition: 2\nendif::[]\n', ['info {edition}: "edition" has no value here: line 4 sets it further down if "print" is set.']],
    ['that is set under two conditions, of which the nearest one counts', 'ifdef::print[]\n:edition: 2\nendif::[]\nifdef::web[]\n:edition: 3\nendif::[]\n\nNew in {edition}.\n\nifdef::draft[]\n:edition: 4\nendif::[]\n', ['info {edition}: "edition" has no value here: line 5 sets it if "web" is set.']],
    ['that is set where something is not set', '= Book\n:web:\n\nifndef::web[]\n:edition: 2\nendif::[]\n\nNew in {edition}.\n', ['info {edition}: "edition" has no value here: line 5 sets it if "web" is not set.']],
    ['that is set for one value of another', '= Book\n:level: 1\n\nifeval::["{level}" == "2"]\n:edition: 2\nendif::[]\n\nNew in {edition}.\n', ['info {edition}: "edition" has no value here: line 5 sets it if "level" is "2".']],
    ['that is set for one value of another, where that has any', 'ifeval::["{level}" == "2"]\n:edition: 2\nendif::[]\n\nifdef::level[]\nNew in {edition}.\nendif::[]\n:level: 1\n', ['info {edition}: "edition" has no value here: line 2 sets it if "level" is "2".']],
    ['that is set for some values of another', '= Book\n:level: 1\n\nifeval::[{level} > 2]\n:edition: 2\nendif::[]\n\nNew in {edition}.\n', ['info {edition}: "edition" has no value here: line 5 sets it if {level} > 2 holds.']],
    ['that needs two conditions', 'ifdef::print[]\nifndef::draft[]\n:edition: 2\nendif::[]\nendif::[]\n\nNew in {edition}.\n', ['info {edition}: "edition" has no value here: line 3 sets it if "print" is set.']],
    ['that needs one more than are named', 'ifdef::a[]\nifdef::b[]\nifdef::c[]\nifdef::d[]\nifdef::e[]\n:x: 1\nendif::[]\nendif::[]\nendif::[]\nendif::[]\nendif::[]\n\n{x}\n', ['info {x}: "x" has no value here: line 6 sets it if "a" is set and "b" is set and "c" is set and "d" is set and more conditions are met.']],
    ['under the same condition as the entry below', 'ifdef::print[]\nNew in {edition}.\n\n:edition: 2\nendif::[]\n', ['warning {edition}: "edition" has no value here: it is set further down, in line 4.']],
    ['under a condition of which the entry needs one more', 'ifdef::print[]\nNew in {edition}.\n\nifdef::draft[]\n:edition: 2\nendif::[]\nendif::[]\n', ['info {edition}: "edition" has no value here: line 5 sets it further down if "draft" is set.']],
    ['that is set where nobody can see it', 'ifdef::web[]\nifndef::web[]\n:edition: 2\nendif::[]\nendif::[]\n\nNew in {edition}.\n', []],
    ['that no entry above gives a value under any condition, as another one takes it away', 'ifdef::print[]\n:x: 1\nendif::[]\n:x!:\n\n{x}\n\nifdef::web[]\n:x: 2\nendif::[]\n', ['info {x}: "x" has no value here: line 9 sets it further down if "web" is set.']],
    ['that is taken away where the condition of the entry is met', 'ifdef::print[]\n:x: 1\nendif::[]\nifdef::print[]\n:x!:\nendif::[]\n\n{x}\n', []],
    ['that is taken away where it is not met', 'ifdef::print[]\n:x: 1\nendif::[]\nifndef::print[]\n:x!:\nendif::[]\n\n{x}\n', ['info {x}: "x" has no value here: line 2 sets it if "print" is set.']],
    ['that the nearest entry sets for others', 'ifdef::print[]\n:x: 1\nendif::[]\nifndef::web[]\n:x!:\nendif::[]\nifdef::web[]\n{x}\nifndef::web[]\n:x: 3\nendif::[]\nendif::[]\n', ['info {x}: "x" has no value here: line 2 sets it if "print" is set.']],
    ['that has a value where a name is set, and one where it has a value', 'ifdef::level[]\n:x: 1\nendif::[]\n:x!:\nifdef::level[]\n:x: 2\n:x!:\nendif::[]\n\nifeval::["{level}" == "2"]\n{x}\nendif::[]\n:level: 1\n', ['warning {x}: "x" has no value here, although line 6 sets it.']],
    ['that only the PDF sets', 'ifdef::backend-pdf[]\n:x: 1\nendif::[]\n\n{x}\n', ['info {x}: "x" has a value in the PDF only: line 2 sets it there.']],
    ['that only the PDF sets, by its format', 'ifeval::["{backend}" == "pdf"]\n:x: 1\nendif::[]\n\n{x}\n', ['info {x}: "x" has a value in the PDF only: line 2 sets it there.']],
    ['that what is no page sets', 'ifndef::backend-html5[]\n:x: 1\nendif::[]\n\n{x}\n', ['info {x}: "x" has a value in the PDF only: line 2 sets it there.']],
    ['that only the PDF sets below', '{x}\n\nifdef::backend-pdf[]\n:x: 1\nendif::[]\n', ['info {x}: "x" has no value here: line 4 sets it further down, in the PDF only.']],
    ['that the PDF sets under one more condition', 'ifdef::backend-pdf[]\nifdef::print[]\n:x: 1\nendif::[]\nendif::[]\n\n{x}\n', ['info {x}: "x" has no value here: line 3 sets it if "backend-pdf" is set and "print" is set.']],
    ['in the PDF, where the page sets it', 'ifdef::backend-html5[]\n:x: 1\nendif::[]\n\nifdef::backend-pdf[]\n{x}\nendif::[]\n', []],
    ['of another format', 'ifdef::backend-docbook5[]\n:x: 1\nendif::[]\n\n{x}\n', []],
    ['that has a value in the PDF, which makes the title later than the page', '{set:x:A}\n\n.{x}\nimage::a.png[]\n', []],
    ['on a line that the page leaves out', ':attribute-missing: drop-line\n\nText\n{nope} pass:a[{x}]\n\n:x: 1\n', ['warning {nope}: Undefined attribute: nope']],
    ['in code, where nothing sets it', '[subs=attributes]\n----\nif (x) {return}\n----\n\nifdef::web[]\n[subs=attributes]\n----\n{return}\n----\nendif::[]\n', []],
    ['in a poem, where nothing sets it', '[verse]\n{nope}\n', ['warning {nope}: Undefined attribute: nope']],
    ['in code, where it is set further down', '[subs=attributes]\n----\n{x}\n----\n\n:x: 1\n', ['warning {x}: "x" has no value here: it is set further down, in line 6.']],
    ['that an include needs which therefore names no file', 'include::gone/{nope}.adoc[]\n', []],
    ['that is only compared', 'ifeval::["{edition}" == "2"]\nNew\nendif::[]\n\n:edition: 2\n', []],
    ['that is only compared, and that nothing sets', 'ifeval::["{edition}" == "2"]\nNew\nendif::[]\n', ['warning {edition}: Undefined attribute: edition']],
    ['that nobody sees', '////\n{nope}\n////\n\n\\{nope} and `+{nope}+`\n', []],
    ['with a name of AsciiDoc', '{toc} {author} {Email}\n', []],
    ['where the entry needs another value of the same attribute', '= Book\n:level: 3\n\nifeval::["{level}" == "1"]\n{x}\nendif::[]\n\nifeval::["{level}" == "2"]\n:x: 1\nendif::[]\n', []],
    ['with the last entries above alone', `ifdef::print[]\n:x: 1\nendif::[]\n\n${'ifdef::web[]\n:x!:\nendif::[]\n\n'.repeat(19)}{x}\n`, ['info {x}: "x" has no value here: line 2 sets it if "print" is set.']],
    ['with none of those far above', `ifdef::print[]\n:x: 1\nendif::[]\n\n${'ifdef::web[]\n:x!:\nendif::[]\n\n'.repeat(20)}{x}\n`, []],
  ])('says why: %s', (_, content, said) => {
    expect(saidOfText(content)).toEqual(said);
  });

  test.each<[string, string, string]>([
    ['below', `${within('ifdef::web[]', '{x}')}\n${within('ifndef::web[]', ':x: 1')}`, 'line 6 sets it only where "web" is not set'],
    ['above', `${within('ifndef::web[]', ':x: 1')}\n${within('ifdef::web[]', '{x}')}`, 'line 2 sets it only where "web" is not set'],
    ['that asks for one of two', `${within('ifdef::web,print[]', '{x}')}\n${within('ifndef::web+print[]', within('ifndef::web[]', ':x: 1'))}`, 'line 7 sets it only where "web" is not set'],
    ['to the end of the text', `${within('ifdef::web[]', '{x}')}\nifndef::web[]\n:x: 1\n`, 'line 6 sets it only where "web" is not set'],
    ['within one that is met', within('ifdef::print[]', `${within('ifdef::web[]', '{x}')}\n${within('ifndef::web[]', ':x: 1')}`), 'line 7 sets it only where "web" is not set'],
  ])('is not said to have one in lines that are left out with it: %s', (_, content, said) => {
    expect(saidOfText(content)).toEqual([`warning {x}: "x" has no value here: ${said}.`]);
  });

  test('is told so of one that needs another condition as well', () => {
    expect(saidOfText(`${within('ifdef::web[]', '{x}')}\n${within('ifndef::web[]', within('ifdef::print[]', ':x: 1'))}`)).toEqual(['info {x}: "x" has no value here: line 7 sets it only where "web" is not set.']);
  });

  test('is told so of one in a file that is included there', () => {
    expect(saidOf({ 'book.adoc': `${within('ifdef::web[]', '{x}')}\n${within('ifndef::web[]', 'include::a.adoc[]')}`, 'a.adoc': ':x: 1\n' }, 'book.adoc')).toEqual(['warning {x}: "x" has no value here: a.adoc sets it only where "web" is not set.']);
  });

  test.each<[string, string, string]>([
    ['below the condition', 'include::a.adoc[]\nendif::[]\n\n:x: 1\n', 'it is set further down, in line 8'],
    ['behind a file that would close it, but is left out itself', 'include::a.adoc[]\ninclude::b.adoc[]\n\n:x: 1\n', 'line 8 sets it only where "web" is not set'],
    ['under it', 'include::a.adoc[]\n:x: 1\nendif::[]\n', 'line 6 sets it only where "web" is not set'],
    ['in a file under it', 'include::a.adoc[]\ninclude::c.adoc[]\nendif::[]\n', 'c.adoc sets it only where "web" is not set'],
  ])('is told of a condition that an included file opens, and of an entry %s', (_, below, said) => {
    const files = { 'book.adoc': `${within('ifdef::web[]', '{x}')}\n${below}`, 'a.adoc': 'ifndef::web[]\n', 'b.adoc': 'endif::[]\n', 'c.adoc': ':x: 1\n' };
    expect(saidOf(files, 'book.adoc')).toEqual([`warning {x}: "x" has no value here: ${said}.`]);
  });

  test.each<[string, string, string]>([
    ['above', '= Book\n:x: 1\n:x!:\n\nifdef::print[]\n:x: 2\n:x: 3\n:x!:\n\n{x}\n\n:x: 4\nendif::[]\n\n:x: 5\n', ', although line 7 sets it.'],
    ['above, for everybody', 'ifdef::print[]\n:x: 1\nendif::[]\n\n:x: 2\n:x!:\n\nifdef::print[]\n{x}\nendif::[]\n', ', although line 5 sets it.'],
    ['below', 'ifdef::print[]\n{x}\n\n:x: 1\nendif::[]\n\n:x: 2\n', ': it is set further down, in line 4.'],
    ['below, for everybody', 'ifdef::print[]\n{x}\nendif::[]\n\n:x: 1\n\nifdef::print[]\n:x: 2\nendif::[]\n', ': it is set further down, in line 5.'],
  ])('under a condition is explained by the nearest entry %s', (_, content, said) => {
    expect(saidOfText(content)).toEqual([`warning {x}: "x" has no value here${said}`]);
  });

  test('names the entry above that is nearest', () => {
    expect(saidOfText('= Book\n:x: 1\n:x: 2\n:x!:\n:x: 3\n:x!:\n\n{x}\n\n:x: 4\n')).toEqual(['warning {x}: "x" has no value here, although line 5 sets it.']);
  });

  test.each<[string, Record<string, string>, string[]]>([
    ['a later chapter', { 'book.adoc': '= Book\n\ninclude::a.adoc[]\n\ninclude::b.adoc[]\n', 'b.adoc': ':edition: 2\n' }, ['warning {edition}: "edition" has no value here: b.adoc sets it, and comes later in the book.']],
    ['the book, below the chapter', { 'book.adoc': '= Book\n\ninclude::a.adoc[]\n\n:edition: 2\n' }, ['warning {edition}: "edition" has no value here: book.adoc sets it further down, in line 5.']],
    ['a file that a part includes later', { 'book.adoc': '= Book\n\ninclude::part.adoc[]\n', 'part.adoc': 'include::a.adoc[]\n\ninclude::b.adoc[]\n', 'b.adoc': ':edition: 2\n' }, ['warning {edition}: "edition" has no value here: b.adoc sets it, and comes later in the book.']],
    ['the part around the chapter, below it', { 'book.adoc': '= Book\n\ninclude::part.adoc[]\n', 'part.adoc': 'include::a.adoc[]\n\n:edition: 2\n' }, ['warning {edition}: "edition" has no value here: part.adoc sets it further down, in line 3.']],
    ['a part behind the one around the chapter', { 'book.adoc': '= Book\n\ninclude::part.adoc[]\n\ninclude::b.adoc[]\n', 'part.adoc': 'include::a.adoc[]\n', 'b.adoc': ':edition: 2\n' }, ['warning {edition}: "edition" has no value here: b.adoc sets it, and comes later in the book.']],
    ['a chapter above, and the book takes it away', { 'book.adoc': '= Book\n\ninclude::b.adoc[]\n\n:edition!:\n\ninclude::a.adoc[]\n', 'b.adoc': ':edition: 2\n' }, ['warning {edition}: "edition" has no value here, although b.adoc sets it.']],
    ['a chapter that only a condition brings, which nobody reads', { 'book.adoc': '= Book\n\nifdef::print[]\ninclude::b.adoc[]\nendif::[]\n\ninclude::a.adoc[]\n', 'b.adoc': ':edition: 2\n' }, ['warning {edition}: Undefined attribute: edition']],
    ['a chapter above, under a condition', { 'book.adoc': '= Book\n\ninclude::b.adoc[]\n\ninclude::a.adoc[]\n', 'b.adoc': 'ifdef::print[]\n:edition: 2\nendif::[]\n' }, ['info {edition}: "edition" has no value here: b.adoc sets it if "print" is set.']],
    ['a file of which an include takes other lines', { 'book.adoc': '= Book\n\ninclude::b.adoc[tags=body]\n\ninclude::a.adoc[]\n', 'b.adoc': ':edition: 2\n\n// tag::body[]\nText\n// end::body[]\n' }, []],
    ['the book below, where both need the same condition', { 'book.adoc': '= Book\n\nifdef::print[]\ninclude::a.adoc[]\n\n:edition: 2\nendif::[]\n' }, ['warning {edition}: "edition" has no value here: book.adoc sets it further down, in line 6.']],
    ['the book, which only shows the chapter as an example', { 'book.adoc': '= Book\n:edition: 2\n\n----\ninclude::a.adoc[]\n----\n' }, []],
    ['a chapter below one that is not loaded', { 'book.adoc': '= Book\n\ninclude::late.adoc[]\n\ninclude::a.adoc[]\n\n:edition: 2\n' }, []],
    ['a chapter below one that is not there', { 'book.adoc': '= Book\n\ninclude::gone.adoc[]\n\ninclude::a.adoc[]\n\n:edition: 2\n' }, ['warning {edition}: "edition" has no value here: book.adoc sets it further down, in line 7.']],
  ])('knows the order of the book: %s', (_, files, said) => {
    expect(saidOf({ ...files, 'a.adoc': 'New in {edition}.\n' }, 'a.adoc')).toEqual(said);
  });

  test('names the file as the project does', () => {
    const texts: Record<string, string> = { a: '= Book\n\n{edition}\n\ninclude::b[]\n', b: ':edition: 2\n' };
    const index = indexOf('a', (id) => texts[id] ?? null, (_, target) => target, 'a', (id) => `chapters/${id}.adoc`);
    expect(computeDiagnostics(index, 'a', texts.a).map(({ message }) => message)).toEqual(['"edition" has no value here: chapters/b.adoc sets it, and comes later in the book.']);
  });

  test('is not explained by a file that the open text no longer includes', () => {
    const texts: Record<string, string> = { a: '{edition}\n\ninclude::b[]\n', b: ':edition: 2\n' };
    const index = indexOf('a', (id) => texts[id] ?? null, (_, target) => target);
    expect(computeDiagnostics(index, 'a', texts.a)).toHaveLength(1);
    expect(computeDiagnostics(index, 'a', '{edition}\n')).toEqual([]);
  });

  test('is right where the project sets it', () => {
    expect(saidOf({ 'book.adoc': '{edition}\n\n:edition: 2\n' }, 'book.adoc', new Map([['edition', '1']]))).toEqual([]);
  });

  test('is not judged by an entry below while nobody has read the files it includes', () => {
    expect(saidWithoutProject('{edition}\n\n:edition: 2\n')).toEqual(['"edition" has no value here: it is set further down, in line 3.']);
    expect(saidWithoutProject('include::settings.adoc[]\n\n{edition}\n\n:edition: 2\n').filter((message) => message.includes('edition'))).toEqual([]);
  });

  test('is told to stop now and then where thousands are to be explained', () => {
    const content = `${'{x} '.repeat(20_000)}\n\n:x: 1\n`;
    const index = indexOf('book.adoc', () => content, () => null);
    expect(computeDiagnostics(index, 'book.adoc', content)).toHaveLength(20_000);
  });
});

describe('an entry that has no effect where it stands', () => {
  const HINT = 'counts only in the header, above the first blank line.';

  test.each<[string, string, string[]]>([
    ['below the header', '= Book\n:toc:\n\n:pdf-theme: dark\n\nText\n', [`info :pdf-theme:: "pdf-theme" ${HINT}`]],
    ['in the header', '= Book\n:toc:\n:pdf-theme: dark\n\nText\n', []],
    ['above the title', ':pdf-theme: dark\n\n= Book\n\nText\n', []],
    ['of a name that counts anywhere', '= Book\n\n:imagesdir: pics\n:icons: font\n', []],
    ['of a list of contents that stands further down', '= Book\n:toc: macro\n\n:toc-title: In here\n:toclevels: 1\n:toc-class: small\n\ntoc::[]\n', []],
    ['in a text', '= Book\n\nText {set:toc:left}\n', []],
  ])('is pointed out: %s', (_, content, said) => {
    expect(saidOfText(content)).toEqual(said);
  });

  test('is pointed out in a file of attributes with a blank line in it', () => {
    const files = { 'book.adoc': '= Book\ninclude::settings.adoc[]\n\nText\n', 'settings.adoc': ':toc:\n\n:doctype: book\n' };
    expect(saidOf(files, 'settings.adoc')).toEqual([`info :doctype:: "doctype" ${HINT}`]);
  });

  test('is none in the header a chapter has for those who read it alone', () => {
    const files = { 'book.adoc': '= Book\n\ninclude::a.adoc[leveloffset=+1]\n', 'a.adoc': '// Alone or in the book\n:doctype: article\n= Chapter\n:toc:\n\n:title-page: a\n\nText\n' };
    expect(saidOf(files, 'a.adoc')).toEqual([`info :title-page:: "title-page" ${HINT}`]);
    expect(saidOf({ ...files, 'a.adoc': '= Chapter\n:toc:' }, 'a.adoc')).toEqual([]);
  });
});
