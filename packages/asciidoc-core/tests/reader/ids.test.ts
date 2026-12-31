import { DocumentReadings, idsOfFileInSteps, readIdsInSteps, type DocumentIds, type FileIds } from '../../src/reader';
import { idsOfFile, readIds } from './reading';
import { IdCollector } from '../../src/reader/ids-of-reading';
import { inOneGo, LINES_IN_STEP } from '../../src/reader/steps';
import { workInSteps } from './pauses';
import { deadLinksOf, MAIN, namedIn, optionsFor, type Surroundings } from './reading';

const readingsOf = (text: string, surroundings: Surroundings = {}): DocumentReadings => new DocumentReadings(text, optionsFor({ ...surroundings, attributes: { embedded: '', showtitle: '', ...surroundings.attributes } }));

/** What a cross reference can lead to on the page. */
function namesOn(text: string, surroundings?: Surroundings): string[] {
  const readings = readingsOf(text, surroundings);
  return [...inOneGo(readings.idsOfInSteps(readings.read(new Map(), true))).names].toSorted();
}

/** The names of the cross references that lead nowhere. */
function deadIn(text: string, surroundings: Surroundings = {}, file = MAIN): string[] {
  const { links, isExact } = deadLinksOf(readingsOf(text, surroundings), file, namedIn([text, ...Object.values(surroundings.files ?? {})]));
  expect(isExact).toBe(true);
  return links.map(({ target }) => target);
}

const idsIn = (text: string, surroundings?: Surroundings): DocumentIds => readIds(readingsOf(text, surroundings));

/** The names of the titles and anchors, those of a file only if one is given. */
const symbolsOf = ({ symbols }: FileIds, file?: string): string[] => symbols.filter(({ fileId }) => file === undefined || fileId === file).map(({ kind, name }) => `${kind} ${name}`);

const targetsOf = ({ references }: FileIds): string[] => references.map(({ target }) => target);

describe('the ids on a page', () => {
  it.each([
    ['== Doc\n\n== Doc\n\n== Doc', '_doc _doc_2 _doc_3'], ['[[_doc]]\ntext\n\n== Doc\n\n== Doc', '_doc _doc_2 _doc_3'], ['== Doc\n\nSee [[_doc_2]]here.\n\n== Doc', '_doc _doc_2 _doc_3'],
    ['== Doc\n\n== Doc 2\n\n== Doc', '_doc _doc_2 _doc_3'], [':idseparator: -\n\n== Doc\n\n== Doc', '_doc _doc-2'], [':idseparator:\n\n== Doc\n\n== Doc', '_doc _doc2'],
    ['[#_a]\n== B\n\n== A\n\n== A', '_a _a_2 _a_3'], ['== A\n\n[discrete]\n== A\n\n== A', '_a _a_2 _a_3'], [':sectids!:\n\n== A\n\n:sectids:\n\n== A', '_a'], ['== A [[x]]\n\n== A', '_a x'],
    ['== [[x]]A\n\n== [[x]]A', '_a _a_2 x'], ['a [[x]] b\n\n[#x]\n== A\n\n== X', '_x x'], ['== A\n\n----\n[[_a_2]]\n----\n\n== A', '_a _a_2'], ['|===\na|== A\n|===\n\n== A', '_a _a_2'],
    ['|===\n2*a|== A\n|===\n\n== A', '_a _a_2 _a_3'], ['|===\n|a [[_a]]\n|===\n\n== A', '_a'], ['* [[[_a]]] x\n\n== A', '_a'], ['[bibliography]\n* [[[_a]]] x\n\n== A', '_a _a_2'],
    ['[bibliography]\n== Refs\n\n* [[[_a]]] x\n* [[[b,B]]] y\n\n== A', '_a _a_2 _refs b'], ['[bibliography]\n== Refs\n\n. [[[_a]]] x\n\n== A', '_a _refs'],
    ['[bibliography]\n* a\n** [[[_a]]] x\n\n== A', '_a'], ['[bibliography]\n* [[_a]] x\n\n== A', '_a'], ['* [[_a]] x\n\n== A', '_a _a_2'],
    ['[bibliography]\n== Refs\n\ntext [[[_a]]]\n\n== A', '_a _refs'], ['[bibliography]\n== Refs\n\n=== Deeper\n\n* [[[_a]]] x\n\n== A', '_a _deeper _refs'],
    ['[bibliography]\n* \\[[[_a]]] x\n\n== A', '_a'], ['[[_a]]Term:: x\n\n== A', '_a _a_2'], ['[[_a]] Term:: [[_b]] x\n\n== A\n\n== B', '_a _a_2 _b'], ['= T\n\ntext\n\n== A', '_a preamble'],
    ['= T\n:toc:\n\ntext\n\n== A', '_a preamble toc toctitle'], ['= T\n:toc: preamble\n\ntext\n\n== A', '_a preamble toc toctitle'], ['= T\n:toc: preamble\n\n== A', '_a'],
    ['= T\n:toc: macro\n\ntoc::[]\n\n== A', '_a preamble toc toctitle'], ['= T\n:toc: macro\n\n== A', '_a'], ['= T\n:toc:\n\ntext', ''], ['= T\n:toc:\n:toc-placement!:\n\n== A', '_a'],
    ['= T\n:toc:\n\n|===\na|== A\n|===', '_a'], ['= T\n\n|===\na|= C\n:toc:\n\n== A\n|===', '_a toc toctitle'], ['= T\n\nx footnote:[y]', 'footnotes'],
    ['= T\n:nofootnotes:\n\nx footnote:[y]', ''], ['----\nfootnote:[y]\n----', ''], [String.raw`x \footnote:[y]`, ''], ['.T footnote:[y]\ntext', 'footnotes'], ['[[a ]]\ntext\n\n[[b, ]]text', 'a b'],
    ['x [[a ]]y', 'a'], ['x [[a, ]]y', 'a'], [String.raw`x [[a,L]]y anchor:b[] \[[c]]d`, 'a b'], ['[subs=macros]\n----\n[[a]]\n----', 'a'], ['[subs=quotes]\n----\n[[a]]\n----', ''], ['[#a]*x* and [#b.r]#y#', 'a b'], ['[[a]]\n[[b]]\ntext', 'b'],
    [':k: [[a]]\n\ntext {k}', 'a'], ['[id=a]\n* x\n\ntext', 'a'], ['* x\n[id=a1]\nTq\n\ntext', ''], ['// [[a]]\n\n////\n[[b]]\n////\n\ntext', ''],
    [':n: q\n\n[[{n}]]\ntext\n\n[#{n}2]\nmore', 'q q2'], [String.raw`stem:[[[a\]\]]`, ''], ['ifdef::x[]\n[[a]]\nendif::[]\n\nifndef::x[]\n[[b]]\nendif::[]\ntext', 'b'],
    [':attribute-missing: drop-line\n\n[[a]]{nope}\nb [[c]]', 'c'], ['.[[a]]Title\ntext', 'a'], ['A::\n[[a]]b', 'a'], ['[quote, x [[a]]]\nq', ''], ['[[a]]', ''], ['`` [[a]]', 'a'],
    ['[subs=attributes]\n[[a]]text\n\n[subs=attributes]\n[[b ]]\ntext anchor:c[] [#d]#e#', ''], ['[subs=quotes]\nx [[a]]y [#b]#z# anchor:c[]', 'b'], ['[subs=macros]\nx [[a]]y [#b]#z# anchor:c[]', 'a c'],
    ['[[a]]\n== A [[b]] [[c]]', 'a b c'], ['[subs=quotes]\nx {set:v:[[a]]}\n\ny {set:v:[[b]]}', 'b'],
    ['[id=""]\n== A\n\n== A', '_a'], ['[subs=macros]\n----\nfootnote:[y]\n----', 'footnotes'],
    ['= cmd(8)\n:doctype: manpage\n:sectids!:\n\n== Other\n\ntext\n\n== B\n\nx', ''],
    ['[#a]\n[#b]\n== C', 'b'], ['\n[[x]]Two\n---\n\n== Two', '_two x'],
  ])('of %j are those Asciidoctor writes: %j', (text, ids) => {
    expect(namesOn(text).join(' ')).toBe(ids);
  });

  it.each([
    ['|===\na|= C\n:toc:\n\ntext\n|===', ''], ['|===\na|[#k1]\n= Alpha\n|===', ''], ['|===\na|= Alpha [[k2]]\n\nx\n|===', ''], ['[[x]]\n[partintro]\n--\n[[y]]\nb\n--', ''],
    ['== image:i.png[Alpha]\n\n[discrete]\n== image:i.png[Alpha]\n\n== image:i.png[Alpha]\n\n[discrete]\n== image:i.png[Alpha]', '_2 _3'],
    ["image:x.png[Alt,id='j k'] image:a b.png[id=j,k] link:x[ id = l ] https://a.b[*a*, id=m, b] mailto:a@b[c,id=n]", 'j j k l m n'],
    [String.raw`\image:x.png[id=j] +image:x.png[id=k]+ xref:x[a,id=l] a [id=m] image::x.png[id=n] a image:x.png [id=o] icon:x[id=p] image:x.png[id=]`, ''],
    ['[subs=quotes]\nimage:x.png[id=j]', ''], [':compat-mode:\n\nlink:x[a,id=l] image:x.png[id=j]', 'j'],
  ])('of %j are no more and no fewer than Asciidoctor writes: %j', (text, ids) => {
    expect(namesOn(text).join(' ')).toBe(ids);
  });

  it('of images and links are found however long the line is', () => {
    expect(namesOn(`a ${'[id=x]'.repeat(5000)} image:x.png[id=j]`)).toEqual(['j']);
  });

  it('go on where a file is included twice', () => {
    expect(namesOn('== A\n\ninclude::a.adoc[]\n\ninclude::a.adoc[]', { files: { 'a.adoc': '== A\n\n[[z]]\nt\n' } })).toEqual(['_a', '_a_2', '_a_3', 'z']);
  });

  it('are without those of the page where a chapter is read alone', () => {
    expect(namesOn('text\n\n== A\n\nx footnote:[y]', { start: 'chapter' })).toEqual(['_a']);
  });
});

describe('a cross reference that leads nowhere', () => {
  it.each([
    ['See <<a>> and xref:b[B].\n\n[[b]]\ntext', ['a']], ['See <<_doc>> and <<_doc_2>> and <<_doc_3>>.\n\n== Doc\n\n== Doc', ['_doc_3']], ['<<_what_s_new>> <<_whats_new>>\n\n== What\'s new?', ['_what_s_new']],
    ['<<preamble>> <<toc>> <<footnotes>>', ['preamble', 'toc', 'footnotes']], ['= T\n:toc:\n\n<<preamble>> <<toc>> <<footnotes>> footnote:[x]\n\n== A', []],
    ['----\n<<a>>\n----\n\n// <<b>>\n\n`+<<c>>+` pass:[<<d>>] pass:m[<<g>>] pass:c,m[<<e>>] \\<<f>>', ['e']], ['|===\n|<<a>>\n\na|<<b>>\n|===', ['a', 'b']], ['* a\n[id=a1]\nTq\n\n<<a1>>', ['a1']],
    [':k: <<a>>\n\ntext', ['a']], ['[[b]]\ntext {set:v:<<a>> <<b>>}', ['a']], ['<<a>>\n\ntext {set:v:[[a]]}\n\n++++\n{set:w:<<b>>}', []], ['.See <<a>>\ntext', ['a']], ['[quote, "<<a>>"]\ntext', []], ['----\n{set:v:<<a>>}\n----\n\ntext {set:v:<<b>>}', ['b']], ['[comment]\n== T [[t]]\n\n<<t>> <<_t>>', ['_t']], ['[cols=2*a]\n|===\n|a |b\n|[discrete]\n== T\n|===\n\n<<_t>>', ['_t']],
  ])('is found or not in %j: %j', (text, dead) => {
    expect(deadIn(text)).toEqual(dead);
  });

  it.each([
    ['the document shows the link, a condition the target', 'See <<_in>>.\n\nifdef::x[]\n== In\nendif::[]', ['_in']],
    ['the same condition shows both', 'ifdef::x[]\nSee <<_in>>.\n\n== In\nendif::[]', []],
    ['a condition shows the link, the document the target', 'ifdef::x[]\nSee <<_in>>.\nendif::[]\n\n== In', []],
    ['two conditions show one each', 'ifdef::x[]\nSee <<_in>>.\nendif::[]\n\nifdef::y[]\n== In\nendif::[]', []],
    ['the condition of the link hides the target', 'ifdef::x[]\nSee <<_below>>\n\n|===\nendif::[]\n\n== Below', []],
    ['another condition sets what shows the link, and has the target', 'ifdef::print[]\n:notes:\nendif::[]\n\nifdef::print[]\n== Print notes\nendif::[]\n\nifdef::notes[]\nSee <<_print_notes>>.\nendif::[]', []],
    ['the same with a condition that takes something away', ':web:\n\nifndef::web[]\n:print:\n\n== In print\nendif::[]\n\nifdef::print[]\nSee <<_in_print>>.\nendif::[]', []],
    ['a comparison shows both', 'ifeval::["{x}" == "pro"]\n== Part {x}\n\nSee <<_part_pro>> and <<_part_>>.\nendif::[]', ['_part_']],
  ])('is judged by the reading of its line, or by what the project has, where %s', (_, text, dead) => {
    expect(deadIn(text)).toEqual(dead);
  });

  it('is none where a condition of another file shows both the link and the target', () => {
    const files = { 'a.adoc': 'ifdef::print[]\n:notes:\n\n== Print notes\nendif::[]\n', 'b.adoc': 'ifdef::notes[]\nSee <<_print_notes>> and <<gone>>.\nendif::[]\n' };
    expect(deadIn('include::a.adoc[]\n\ninclude::b.adoc[]', { files }, 'b.adoc')).toEqual(['gone']);
    expect(deadIn('ifdef::print[]\ninclude::a.adoc[]\nendif::[]\n\ninclude::b.adoc[]', { files }, 'b.adoc')).toEqual(['gone']);
  });

  it('is none in a text the render leaves out', () => {
    expect(deadIn('[cols=2*]\n|===\n|<<a>>|b\n|<<c>>\n|===')).toEqual(['a']);
  });

  it('has the line it stands on', () => {
    expect(deadLinksOf(readingsOf('a\n\n<<x>>\n\nb <<y>>'), MAIN, () => false).links).toEqual([{ kind: 'xref', target: 'x', fileId: MAIN, line: 3, range: { from: 3, to: 8 } }, { kind: 'xref', target: 'y', fileId: MAIN, line: 5, range: { from: 12, to: 17 } }]);
  });

  it('is looked for without anything told to the document', () => {
    expect(deadLinksOf(new DocumentReadings('ifdef::x[]\n<<a>>\nendif::[]', { file: MAIN }), MAIN, () => false).links.map(({ target }) => target)).toEqual(['a']);
  });

  it('is found for the lines of the file alone', () => {
    const files = { 'a.adoc': '<<b>>' };
    expect(deadIn('<<a>>\n\ninclude::a.adoc[]', { files })).toEqual(['a']);
    expect(deadIn('<<a>>\n\ninclude::a.adoc[]', { files }, 'a.adoc')).toEqual(['b']);
  });
});

describe('the ids and cross references of a book in every setting', () => {
  it('has the titles, anchors and links of all conditions, by their places', () => {
    const ids = idsIn('= T\n\n[[a]]\n== One\n\nifdef::x[]\n== Two\n\n<<b>>\nendif::[]\n\nifndef::x[]\n== Three [[c]]\nendif::[]\n\n<<a>>');
    expect(symbolsOf(ids)).toEqual(['anchor a', 'section a', 'section _two', 'section c', 'anchor c']);
    expect(targetsOf(ids)).toEqual(['b', 'a']);
    expect([ids.file, [...ids.files], ids.hasTitle]).toEqual([MAIN, [MAIN], true]);
    expect(idsIn('== One').hasTitle).toBe(false);
  });

  it('gives a title each number that some setting puts behind it', () => {
    expect(symbolsOf(idsIn('== Doc\n\nifdef::x[]\n== Doc\nendif::[]\n\n== Doc'))).toEqual(['section _doc', 'section _doc_2', 'section _doc_2', 'section _doc_3']);
  });

  it('tries two conditions together, and each name of one alone', () => {
    expect(symbolsOf(idsIn('ifdef::x[]\nifdef::y[]\n== {a}In\nendif::[]\nendif::[]\n\nifdef::y[]\n:a: b\nendif::[]\n'))).toEqual(['section _ain']);
    expect(symbolsOf(idsIn(':a: 0\n\nifdef::x+y[]\n:a: 1\nendif::[]\nifdef::y[]\n:a: 2\nendif::[]\n\n== In {a}'))).toEqual(['section _in_0', 'section _in_2']);
  });

  it('knows a name another setting gives a title that all of them show', () => {
    expect(symbolsOf(idsIn('ifdef::x[]\n:a: b\nendif::[]\n\n== In {a}'))).toEqual(['section _in_a', 'section _in_b']);
    expect(symbolsOf(idsIn('ifeval::["{x}" == "v"]\n:a: b\nendif::[]\n\n== In {a}'))).toEqual(['section _in_a', 'section _in_b']);
  });

  it('takes the links of lines no setting shows', () => {
    expect(targetsOf(idsIn('ifdef::x[]\nifndef::x[]\n<<a>> \\<<b>>\nendif::[]\nendif::[]\n\n////\n<<c>>\n////'))).toEqual(['a']);
  });

  it('takes those of a line of attributes that is left out for a name nobody has set', () => {
    expect(targetsOf(idsIn(':attribute-missing: drop-line\n\n[quote, "{who}", "<<a>> +<<b>>+"]\ntext'))).toEqual(['a']);
    expect(targetsOf(idsIn('text\n:attribute-missing: drop-line\n\n[quote, "{who}", "<<a>>"]\ntext'))).toEqual([]);
  });

  it('takes those of a line that an include whose text is not known can make a text of', () => {
    expect(targetsOf(idsIn('* a\n\ninclude::a.adoc[]\n\n  indented <<a>>\n\n----\n<<b>>\n----'))).toEqual(['a']);
    expect(targetsOf(idsIn('* a\n\n  indented <<a>>', { files: {} }))).toEqual([]);
    expect(targetsOf(idsIn('include::a.adoc[]\n\n----\n<<b>>'))).toEqual([]);
  });

  it('has the place of a title with its marker, and that of an anchor with its brackets', () => {
    const text = 'Under\n-----\n\n==  One\n\n[role=x,id=two]\n== Two\n\n[[three,3]]\ntext [#four]#x# [.r#five.s]*y*\n\n[#six]\ntext';
    expect(idsIn(text).symbols.map(({ name, range, nameRange }) => [name, text.slice(range.from, range.to), nameRange && text.slice(nameRange.from, nameRange.to)])).toEqual([
      ['_under', 'Under', undefined], ['_one', '==  One', undefined], ['two', '[role=x,id=two]', 'two'], ['two', '== Two', undefined], ['three', '[[three,3]]', 'three'],
      ['four', '[#four]', undefined], ['five', '[.r#five.s]', undefined], ['six', '[#six]', 'six'],
    ]);
  });

  it('takes along the anchor in a paragraph that is shown as it is written, as Asciidoctor knows its id', () => {
    expect(symbolsOf(idsIn('[subs=attributes]\n[[a ]]\ntext [#b]#c#'))).toEqual(['anchor a']);
  });

  it.each([
    ['xref:c.2[x] xref:c.adoc[x] xref:.c[x]', ''], ['<<c.2>> xref:#c.2[x] xref:c.[x] xref:a.b/c[x] xref:c[x]', 'c.2 #c.2 c. a.b/c c'], [':compat-mode:\n\nxref:c.2[x]', 'c.2'], ['xref:&#167;.2[x]', ''],
    ['[subs=+macros]\n----\nxref:c.2[x] <<c.2>>\n----', 'c.2'], [':k: xref:c.2[x] <<c.2>>\n\n{k}', 'c.2'], ['ifdef::x[]\nxref:c.2[x] <<c.2>>\nendif::[]', 'c.2'],
    ['ifdef::x[]\n:compat-mode:\nendif::[]\n\nxref:c.2[x]', 'c.2'],
  ])('takes from %j the links that lead to an id and not to a file: %j', (text, targets) => {
    expect(idsIn(text).references.flatMap(({ target, leadsToFile }) => (leadsToFile ? [] : [target])).join(' ')).toBe(targets);
  });

  it('gives a title no name that an anchor at the end of another file gives it', () => {
    const { symbols } = idsIn('<<a>>\n\ninclude::a.adoc[]\n\n== S\n\n[[b]]\n== T', { files: { 'a.adoc': '[[a,Label]]\n' } });
    expect(symbols.map(({ kind, name, fileId }) => `${kind} ${name} ${fileId}`)).toEqual(['anchor a a.adoc', 'anchor b main.adoc', 'section b main.adoc']);
  });

  it('leaves out the ids no rename can change', () => {
    const text = ':n: q\n\n[[{n}]]\ntext [[{n}-{gone}]] anchor:{n}[] {set:k:[[s]]}';
    expect(namesOn(text)).toEqual(expect.arrayContaining(['q', 'q-{gone}']));
    expect(idsIn(text).symbols.map(({ name }) => name)).toEqual(['s']);
  });

  it('fills in the names of ids with each value, but does not go on without an end', () => {
    expect(namesOn(':n: a\n:n: b\n\ntext [[x{n}]] y')).toEqual(['xa', 'xb']);
    const long = 'v'.repeat(60_000);
    const names = namesOn(`${Array.from({ length: 30 }, (_, index) => `:n: ${index}${long}`).join('\n')}\n\n${Array.from({ length: 30 }, (_, index) => `[[i${index}{n}]] x`).join('\n')}`);
    expect(names.reduce((sum, id) => sum + id.length, 0)).toBeLessThan(1_200_000);
    expect(namesOn(`:n: a\n\ntext [[${'x'.repeat(1100)}{n}]]`)).toEqual([]);
  });

  it('is found in steps', () => {
    const readings = readingsOf('== A\n\nword\n\n'.repeat(5000));
    const steps = readIdsInSteps(readings);
    let count = 0;
    let step = steps.next();
    for (; step.done !== true; step = steps.next()) count++;
    expect(count).toBeGreaterThan(3);
    expect(step.value.symbols).toHaveLength(5000);
  });

  it('does not try more settings than a book is worth', () => {
    const readings = readingsOf(Array.from({ length: 200 }, (_, index) => `ifdef::x${index}[]\n:a: ${index}\nendif::[]\n\n== T{a}\n\n`).join(''));
    let count = 0;
    const read = readings.readInSteps.bind(readings);
    jest.spyOn(readings, 'readInSteps').mockImplementation((...given) => { count++; return read(...given); });
    readIds(readings);
    expect(count).toBeLessThan(100);
  });
});

describe('the ids and cross references of one file', () => {
  const files = { 'a.adoc': '= Part\n\n[[z]]\n== Same\n\n<<_same>>\n' };
  const book = (text: string): DocumentIds => idsIn(text, { files });
  const ofA = (content: string, of: DocumentIds | null): FileIds => idsOfFile(content, { ...optionsFor({ files }), file: 'a.adoc' }, of);

  it('are those the book has where the file is the book', () => {
    const ids = idsIn('== A\n\n<<_a>>');
    expect(idsOfFile('== A\n\n<<_a>>', optionsFor(), ids)).toEqual({ symbols: ids.symbols, references: ids.references });
  });

  it('have the names of the book and those of the file read alone', () => {
    const ids = ofA(files['a.adoc'], book('= T\n\ntext\n\n== Same\n\ninclude::a.adoc[]'));
    expect(symbolsOf(ids, 'a.adoc').toSorted()).toEqual(['anchor z', 'section _part', 'section z']);
    expect(targetsOf(ids)).toEqual(['_same']);
    expect(symbolsOf(ofA('== Same', book('== Same\n\ninclude::a.adoc[]')))).toContain('section _same');
  });

  it('are read as a chapter too where the book does not have the file, or has it with other conditions', () => {
    expect(symbolsOf(ofA('= Part\n\n== One', null))).toEqual(['section _part', 'section _one']);
    expect(symbolsOf(ofA('= Part\n\n== One', book('= T')))).toEqual(['section _part', 'section _one']);
    expect(symbolsOf(ofA('ifdef::x[]\n= Part\nendif::[]\n\n== One', null))).toEqual(['section _part', 'section _one']);
    expect(symbolsOf(ofA('== One', null))).toEqual(['section _one']);
  });

  it('are found in steps, also where the files in it are long', () => {
    const rows = `|===\n${'|cell <<z>> [[z]]\n'.repeat(9000)}|===\n`;
    const content = `= T\n:y: {set:w}\n\n${'include::rows.adoc[]\n'.repeat(3)}\n<<a>> {set:v:<<b>>}\n\n${'* {set:u:1}\n'.repeat(5000)}`;
    const steps = (): Generator<void, FileIds> => idsOfFileInSteps(readingsOf(content, { files: { 'rows.adoc': rows } }), () => readingsOf(content, { files: { 'rows.adoc': rows }, start: 'chapter' }), null);
    const adding = jest.spyOn(IdCollector.prototype, 'addLink');
    const work = workInSteps(steps());
    const added = adding.mock.calls.map(([{ file }]) => file);
    adding.mockRestore();
    // Each of the two readings goes through some 32,000 lines at least twice.
    expect(work.reduce((sum, one) => sum + one, 0)).toBeGreaterThan(120_000);
    expect(Math.max(...work)).toBeLessThan(2 * LINES_IN_STEP);
    expect(new Set(added)).toEqual(new Set([MAIN]));
    expect(targetsOf(inOneGo(steps()))).toEqual(['a', 'b']);
  });

  it('are read alone only where they are a chapter anyway', () => {
    expect(symbolsOf(idsOfFile('= Part', { ...optionsFor({ start: 'chapter' }), file: 'a.adoc' }, null))).toEqual(['section _part']);
  });

  it('are those of a chapter too where only some setting gives the file a title', () => {
    expect(symbolsOf(idsOfFile('ifndef::x[]\n= Part\nendif::[]\n\ntext\n', optionsFor(), null))).toEqual(['section _part']);
  });

  it.each([
    ['a title', 'include::other.adoc[]\n', '== Theirs\n'],
    ['a paragraph that goes on there', 'See <<mine>>\ninclude::other.adoc[]\n', 'and [[theirs]]the <<rest>>.\n'],
  ])('do not have those of an included file with %s', (_what, content, other) => {
    const { symbols, references } = idsOfFile(content, optionsFor({ files: { 'other.adoc': other } }), null);
    expect(symbols).toEqual([]);
    expect(references.map(({ target }) => target)).toEqual(content.includes('mine') ? ['mine'] : []);
  });
});

/** Files of which each has a condition of its own, so that some dozen readings of all of them cost too much. */
const manyFiles = (count: number): Surroundings => ({ files: Object.fromEntries(Array.from({ length: count }, (_, index) => [`c${index}.adoc`, `${'word\n\n'.repeat(1000)}ifdef::x${index}[]\n<<gone>>\nendif::[]\n`])) });

const includesOf = (count: number): string => Array.from({ length: count }, (_, index) => `include::c${index}.adoc[]\n\n`).join('');

describe('a document that costs too much to read again and again', () => {
  it('keeps the reading of the document alone once the others are too long together', () => {
    const readings = readingsOf(includesOf(60), manyFiles(60));
    const document = readings.read(new Map(), true);
    const first = readings.read(new Map([['x0', true]]), true);
    expect(readings.read(new Map([['x0', true]]), true)).toBe(first);
    for (let index = 1; index < 40; index++) readings.read(new Map([[`x${index}`, true]]), true);
    expect(readings.read(new Map([['x0', true]]), true)).not.toBe(first);
    expect(readings.read(new Map(), true)).toBe(document);
  });

  it('has a reading for each line, as those are read no further than the conditions around it', () => {
    const text = `${Array.from({ length: 60 }, (_, index) => `ifdef::x${index}[]\n<<gone>>\nendif::[]\n\n`).join('')}${includesOf(60)}`;
    const readings = readingsOf(text, manyFiles(60));
    readings.read(new Map(), true);
    const { linesRead } = readings;
    expect(readings.own(MAIN).readings).toHaveLength(61);
    expect(deadLinksOf(readings, MAIN, () => false).links).toHaveLength(60);
    expect(readings.linesRead).toBeLessThan(1.2 * linesRead);
  });

  it('is read no more often than it is without anything kept, where it reaches a limit', () => {
    const files = { 'a.adoc': `${'word\n'.repeat(50)}ifdef::x[]\n<<gone>>\nendif::[]\n` };
    const readings = readingsOf(`${'include::a.adoc[]\n\n'.repeat(10_050)}`, { files });
    expect(readings.own('a.adoc').readings).toHaveLength(2);
    const { linesRead } = readings;
    expect(linesRead).toBeLessThan(700_000);
    readings.read(new Map([['x', true]]), true);
    readings.read(new Map(), true);
    expect(readings.linesRead).toBeLessThan(2 * linesRead + 1000);
  });
});

describe('Where the names of a page stand', () => {
  it('gives the titles and anchors of all files with their places, and not what the page itself brings', () => {
    const chapter = '[[start]]\n== Install\n\nSee [[port]]here.';
    const readings = readingsOf('= Guide\n:toc:\n:v: made\n\n== Install\n\n[[{v}]]\ntext\n\ninclude::chapter.adoc[]', { files: { 'chapter.adoc': chapter } });
    const { names, symbols } = inOneGo(readings.idsOfInSteps(readings.read(new Map(), true)));
    expect(symbols.map(({ kind, name, fileId, range }) => [kind, name, fileId, range.from])).toEqual([
      ['section', '_install', MAIN, 24],
      ['section', 'start', 'chapter.adoc', 10],
      ['anchor', 'start', 'chapter.adoc', 0],
      ['anchor', 'port', 'chapter.adoc', 26],
    ]);
    expect(names).toEqual(new Set(['toc', 'toctitle', 'made', '_install', 'start', 'port']));
  });
});
