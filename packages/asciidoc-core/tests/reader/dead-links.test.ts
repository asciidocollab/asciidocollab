import { DocumentReadings, type DeadLinks } from '../../src/reader';
import { MAIN, namedIn, optionsFor, type Surroundings } from './reading';

const deadLinksOf = (text: string, surroundings: Surroundings = {}, file = MAIN, isNamed = namedIn([text, ...Object.values(surroundings.files ?? {})])): DeadLinks =>
  new DocumentReadings(text, optionsFor(surroundings)).deadLinks(file, isNamed);

/** The targets of the cross references that lead nowhere. */
const deadIn = (text: string, surroundings?: Surroundings, file?: string): string[] => deadLinksOf(text, surroundings, file).links.map(({ target }) => target);

const book = (link: string): string => `= B\n\n[[b]]here\n\ninclude::c.adoc[]\n\ninclude::parts/d.adoc[]\n\ninclude::e.txt[]\n\ninclude::v1.2.adoc[]\n\n${link}\n`;

describe('a cross reference to a file or with a hash', () => {
  const files = { 'c.adoc': '[[q]]in c', 'parts/d.adoc': '[[p]]in d', 'e.txt': '[[t]]in e', 'v1.2.adoc': '[[v]]in v', 'left.adoc': '[[only]]in a file nobody includes' };

  it.each([
    '<<#b>>', 'xref:#b[]', '<<b>>', 'xref:b[]', '<<c.adoc#q>>', '<<c#q>>', 'xref:c.adoc#q[]', 'xref:c#q[]', '<<parts/d.adoc#p>>', '<<parts/d#p>>', 'xref:parts/d.adoc#p[text]', '<<e.txt#t>>', '<<e#t>>', 'xref:v1.2.adoc#v[]', '<<v1.2#v>>', '<<main.adoc#b>>', 'xref:main#b[]',
    '<<gone.adoc#q>>', 'xref:gone.adoc#b[]', 'xref:manual.pdf#p[]',
  ])('is alive where Asciidoctor finds the name on the page, or on another page and the project has it: %s', (link) => {
    expect(deadIn(book(link), { files })).toEqual([]);
  });

  it.each([
    ['<<#zz>>', '#zz'], ['<<c.adoc#zz>>', 'c.adoc#zz'], ['xref:c.adoc#zz[]', 'c.adoc#zz'], ['<<c#only>>', 'c#only'], ['xref:c.adoc[]', 'c.adoc'], ['<<c.adoc>>', 'c.adoc'], ['<<c.adoc#>>', 'c.adoc#'], ['<<gone.adoc#zz>>', 'gone.adoc#zz'], ['xref:manual.pdf[]', 'manual.pdf'], ['<<#>>', '#'], ['<<b&#167;>>', 'b&#167;'],
  ])('is dead where nothing has the name: %s', (link, target) => {
    expect(deadIn(book(link), { files })).toEqual([target]);
  });

  it('leads to another page where only a part of the file is on this one', () => {
    const part = { 'c.adoc': '// tag::a[]\none\n// end::a[]\n\n[[q]]two' };
    expect(deadIn('include::c.adoc[tag=a]\n\n<<c.adoc#q>>\n\n<<q>>', { files: part })).toEqual(['q']);
    expect(deadIn('include::c.adoc[lines=1..2]\n\n<<c.adoc#q>>', { files: part })).toEqual([]);
    expect(deadIn('include::c.adoc[tags=**]\n\n<<c.adoc#q>>', { files: part })).toEqual([]);
  });

  it('is judged by the paths from the document, also in a file further down and in a chapter by itself', () => {
    const chapter = 'see <<../c.adoc#q>> and <<c.adoc#q>> and xref:../gone.adoc#b[] and <<e#zz>>';
    const texts = { 'parts/one.adoc': chapter, '../c.adoc': '[[q]]x' };
    expect(deadIn('include::parts/one.adoc[]\n\n[[b]]\n\ninclude::../c.adoc[]', { files: texts }, 'parts/one.adoc')).toEqual(['e#zz']);
    expect(deadLinksOf(chapter, {}, MAIN, namedIn([chapter, '[[q]]x [[b]]'])).links.map(({ target }) => target)).toEqual(['e#zz']);
    const readings = new DocumentReadings('include::../c.adoc[]\n\n<<../c#zz>> <<../c#q>>', { file: 'book/ch/one.adoc', resolveInclude: () => ({ file: 'book/c.adoc', content: '[[q]]x' }) });
    expect(readings.deadLinks('book/ch/one.adoc', () => true).links.map(({ target }) => target)).toEqual(['../c#zz']);
  });

  it('leads to a file and not to the id of the same name in a macro without a hash', () => {
    const names = new Set(['c.2']);
    expect(deadLinksOf('[[c.2]]x xref:c.2[y] <<c.2>> <<c.2,y>> xref:#c.2[y]', {}, MAIN, (target) => names.has(target)).links.map(({ range }) => range.from)).toEqual([9]);
    expect(deadLinksOf(':compat-mode:\n\n[[c.2]]x xref:c.2[y]', {}, MAIN, (target) => names.has(target)).links).toEqual([]);
  });

  it('is an id as a whole in the compatible mode', () => {
    expect(deadIn(':compat-mode:\n\n[[b]]x <<#b>>')).toEqual(['#b']);
  });
});

const PAGES = { 'c.adoc': '[[q]]x', 'c.sh': '[[t]]x' };

const targetsOf = (text: string, isInProject: boolean): string[] => deadLinksOf(text, { files: PAGES }, MAIN, () => isInProject).links.map(({ target }) => target);

describe('a cross reference in a line that two readings are judged by', () => {
  it('is given once', () => {
    const text = 'ifdef::r[]\n____\ninclude::c.adoc[]\n____\nendif::[]\n\nifdef::p[]\ninclude::c.adoc[]\nendif::[]';
    expect(deadIn(text, { files: { 'c.adoc': '== A <<gone>>' } }, 'c.adoc')).toEqual(['gone']);
  });
});

describe('a cross reference that only the project can judge', () => {
  it('leads to another page, and not to a part of this one that is no AsciiDoc or to an id', () => {
    expect(targetsOf('include::c.sh[]\n\n<<c#t>>', false)).toEqual(['c#t']);
    expect(targetsOf('include::c.adoc[]\n\n<<c#q>>', false)).toEqual([]);
    expect(targetsOf('xref:c.adoc[]', true)).toEqual([]);
  });

  it('has no hash where that belongs to a character', () => {
    expect(targetsOf('<<d&#8217;q>> <<d#q>>', true)).toEqual(['d&#8217;q']);
  });
});

describe('the cross references that are asked for', () => {
  it('find what another setting numbers otherwise, or includes only without what fills the document', () => {
    expect(deadIn(`ifdef::x[]\n[[_same]]\na\n\n<<_same_2>>\nendif::[]\n\nifndef::x[]\n[[_other]]\nb\nendif::[]\n\n${'word\n\n'.repeat(100)}== Same`)).toEqual([]);
    const files = { 'a.adoc': 'word\n'.repeat(10_000), 'b.adoc': `[[in-b]]x\n\n// ${'y'.repeat(1_100_000)}` };
    // With the blanks nothing is left for the last file. Below the last entry both settings go on in the same way.
    const text = `:width: 100\nifdef::x[]\n:width: 0\nendif::[]\n\n${'include::a.adoc[indent={width}]\n\n'.repeat(16)}:width!:\n\n${'word\n\n'.repeat(100)}include::b.adoc[]\n\n${'word\n\n'.repeat(100)}ifdef::x[]\n<<in-b>>\nendif::[]\n\n<<in-b>>`;
    expect(deadLinksOf(text, { files }).links.map(({ line }) => line)).toEqual([text.split('\n').length]);
  });

  it('are the same each time, however far others were read on in between', () => {
    const readings = new DocumentReadings(`ifdef::x[]\n<<gone>> <<Far Away>>\n:y: 1\nendif::[]\n\n${'word\n\n'.repeat(100)}== Far Away`, optionsFor());
    const targets = Array.from({ length: 3 }, () => readings.deadLinks(MAIN, (name) => name === 'gone').links.map(({ target }) => target));
    expect(targets).toEqual([['gone'], ['gone'], ['gone']]);
  });
});

describe('a cross reference by a title or an attribute', () => {
  it('is alive where a title has the text', () => {
    expect(deadIn('== Some Title\n\n<<Some Title>> <<Some title>> <<_some_title>>')).toEqual(['Some title']);
    expect(deadIn('== title\n\n<<title>>')).toEqual(['title']);
    expect(deadIn('ifdef::x[]\n== Some Title\n\n<<Some Title>>\n\n<<Other Title>>\nendif::[]\n\n== Other Title')).toEqual([]);
    expect(deadIn(':sectids!:\n\n== Some Title\n\n<<Some Title>>')).toEqual(['Some Title']);
  });

  it('is alive where the title is written with the same markup, or with an attribute for some of it', () => {
    expect(deadIn(':v: B & C\n\n== S {v}\n\n== *Bold* title\n\n<<S B & C>> <<S {v}>> <<*Bold* title>> <<Bold title>>')).toEqual(['Bold title']);
  });

  it.each([
    ['a title with a text of its own', '[[b,Ref Text]]\n== Bee\n\n<<Ref Text>> <<Bee>>', ['Bee']],
    ['a title with a text behind it', '== Bee [[b,Ref Text]]\n\n<<Ref Text>> <<Bee>>', ['Bee']],
    ['a block with a reftext', '[#b,reftext=Ref Text]\npara\n\n<<Ref Text>>', []],
    ['a block by its title', '[#b]\n.Block Title\npara\n\n<<Block Title>>', []],
    ['a block without an id', '.Block Title\npara\n\n<<Block Title>>', ['Block Title']],
    ['a reftext in place of the title', '[#b,reftext=Ref Text]\n.Block Title\npara\n\n<<Ref Text>> <<Block Title>>', ['Block Title']],
    ['an anchor in a paragraph', 'text [[b,Ref Text]]here\n\n<<Ref Text>>', []],
    ['an anchor macro', 'text anchor:b[Ref Text]\n\n<<Ref Text>>', []],
    ['an anchor in an item', '* [[b,Ref Text]]item\n\n<<Ref Text>>', []],
    ['an attribute in the title', ':v: One\n\n[#b]\n.Title {v}\npara\n\n<<Title One>>', []],
    ['an attribute in the text of an anchor', ':v: One\n\ntext [[b,Ref {v}]]\n\n<<Ref One>>', []],
    ['a discrete title', '[[b,Ref Text]]\n[discrete]\n== Bee\n\n<<Ref Text>> <<Bee>>', ['Bee']],
    ['an id that comes a second time', '[[b,Ref Text]]one\n\n[[b,Other Text]]two\n\n<<Ref Text>> <<Other Text>>', ['Other Text']],
    ['a block whose id is taken', '[[b]]one\n\n[#b]\n.Block Title\ntwo\n\n<<Block Title>>', ['Block Title']],
    ['a break, which is never on the page', '[[b,Ref Text]]\n\'\'\'\n\n<<Ref Text>>', ['Ref Text']],
    ['a title whose id is taken', 'text [[b]]\n\n[[b,Ref Text]]\n== Bee\n\n<<Ref Text>> <<Bee>>', ['Ref Text', 'Bee']],
    ['a title below an anchor that comes twice', '[[b]]one [[b]]\n\n[#b]\n== Bee\n\n<<Bee>>', ['Bee']],
    ['the title of the document', '[[b,Ref Text]]\n= Doc\n\ntext <<Ref Text>>', []],
    ['a block in a cell', '|===\na|[[b,Ref Text]]\npara\n|===\n\n<<Ref Text>>', []],
    ['an anchor of a term', '[[b,Ref Text]]term:: d\n\n<<Ref Text>>', []],
    ['a block title above a title', '.Bee Title\n[[b]]\n== Bee\n\npara\n\n<<Bee Title>> <<Bee>>', ['Bee Title']],
  ])('leads to what has the text as its first name: %s', (_, text, dead) => {
    expect(deadIn(text)).toEqual(dead);
  });

  it.each([
    ['in the region', 'ifdef::x[]\n<<Ref Text>> <<Other Text>>\n\n[[b,Ref Text]]x\nendif::[]'], ['in the document', 'ifdef::x[]\n<<Ref Text>> <<Other Text>>\nendif::[]\n\n[[b,Ref Text]]x'],
    ['of a block in the region', 'ifdef::x[]\n[#b]\n.Ref Text\npara\n\n<<Ref Text>> <<Other Text>>\nendif::[]'], ['far below', `ifdef::x[]\n:a: b\n\n<<Ref Text>> <<Other Text>>\nendif::[]\n\n${'word {a}\n\n'.repeat(200)}[#b]\n.Ref Text\npara`],
  ])('leads to a text %s where a condition leaves it out', (_, text) => {
    expect(deadLinksOf(text, {}, MAIN, () => false)).toMatchObject({ links: [{ target: 'Other Text' }], isExact: true });
  });

  it('is no title behind a hash or in the compatible mode', () => {
    const files = { 'c.adoc': 'x' };
    expect(deadIn('include::c.adoc[]\n\n== Some Title\n\n<<#Some Title>> <<c.adoc#Some Title>> <<Some Title>>', { files })).toEqual(['#Some Title', 'c.adoc#Some Title']);
    expect(deadIn(':compat-mode:\n\n== Some Title\n\n<<Some Title>>')).toEqual(['Some Title']);
  });

  it('is no title whose id something above it has as well', () => {
    expect(deadIn('[[a]]x\n\n[#a]\n== Some Title\n\n[#b]\n== Other Title\n\n[#b]\n== Third Title\n\n<<Some Title>> <<Other Title>> <<Third Title>>')).toEqual(['Some Title', 'Third Title']);
    expect(deadIn(':x:\n\n== {x} Same\n\n== Other {x}\n\n[reftext="{x} Third"]\n== C\n\n[[d, Fourth]]\n== D\n\n<<Same>> <<Other>> <<Third>> <<Fourth>>')).toEqual(['Same', 'Other', 'Third']);
    expect(deadIn('== Some Title [[a]]\n\n== Some Other [[a]]\n\n<<Some Title>> <<Some Other>>')).toEqual(['Some Other']);
  });

  it('is judged by the value of the attribute at its place', () => {
    expect(deadIn('<<{x}>>\n\n:x: a\n\n[[a]]x <<{X}>>\n\n:x: b\n\n<<{x}>> <<main.adoc#{x}>>')).toEqual(['{x}', '{x}', 'main.adoc#{x}']);
    expect(deadIn(':f: c\n\ninclude::c.adoc[]\n\n<<{f}.adoc#q>> xref:{f}#z[]', { files: { 'c.adoc': '[[q]]x' } })).toEqual(['{f}#z']);
    expect(deadIn(':k: <<{x}>>\n:x: a\n\n[[a]]{k}')).toEqual([]);
  });

  it('is alive where one of the values of the attribute makes a name', () => {
    expect(deadIn(':x: a\n\n[[a]]x <<{x}>> <<{y}>>')).toEqual(['{y}']);
    expect(deadLinksOf('[[a]]x\n\nifdef::z[]\n:x: a\n\n<<{x}>> <<{y}>>\nendif::[]', {}, MAIN, () => false).links.map(({ target }) => target)).toEqual(['{y}']);
  });
});

/** Reads the warnings of a text whose regions each change what stands below them, and counts the lines read for them. */
const readFor = (regions: number, isNamed: boolean): { readonly linesRead: number; readonly found: DeadLinks } => {
  const text = `${Array.from({ length: regions }, (_, index) => `ifdef::x${index}[]\n:a: b${index}\n\n<<gone>>\nendif::[]\n\n`).join('')}${'word {a}\n\n'.repeat(3000)}`;
  const readings = new DocumentReadings(text, optionsFor());
  readings.own(MAIN);
  const { linesRead } = readings;
  const found = readings.deadLinks(MAIN, () => isNamed);
  return { linesRead: readings.linesRead - linesRead, found };
};

describe('a cross reference that a condition leaves out', () => {
  it.each([
    ['above', '[[a]]x\n\nifdef::x[]\n<<a>>\nendif::[]'], ['in the region', 'ifdef::x[]\n<<a>>\n\n[[a]]x\nendif::[]'], ['below', 'ifdef::x[]\n<<a>>\nendif::[]\n\ny\n\n[[a]]x'], ['in another region of the same condition', 'ifdef::x[]\n<<a>>\nendif::[]\n\ny\n\nifdef::x[]\n[[a]]x\nendif::[]'],
    ['in a condition of its own within', 'ifdef::x[]\n<<a>>\n\nifdef::y[]\n[[a]]x\nendif::[]\nendif::[]'], ['in a file that a condition of its own includes', 'ifdef::x[]\n<<c>>\n\nifdef::y[]\ninclude::c.adoc[]\nendif::[]\nendif::[]'],
    ['by a condition that shows the link too', 'ifdef::x,y[]\n<<a>>\nendif::[]\n\ntext\n\nifdef::y[]\n[[a]]x\nendif::[]'], ['on the page itself', '= T\n\ntext <<x>>[[x]]\n\n== A\n\nifdef::x[]\n<<preamble>>\nendif::[]'],
    ['at the contents', '= T\n:toc:\n\n== A\n\nifdef::x[]\n<<toc>> <<toctitle>>\nendif::[]'], ['at the notes', 'a footnote:[b]\n\nifdef::x[]\n<<footnotes>>\nendif::[]'], ['by what the condition sets', 'ifdef::x[]\n:p: a\n\n<<a-a>>\nendif::[]\n\ny\n\n[[a-{p}]]x\n'],
    ['a title that gets another number', '== A\n\nifdef::x[]\n== A\n\n<<_a_3>>\nendif::[]\n\n== A\n\ny\n'],
  ])('is alive with its name %s', (_, text) => {
    expect(deadLinksOf(text, { files: { 'c.adoc': '[[c]]x' } }, MAIN, () => true).links).toEqual([]);
  });

  it.each([
    ['only where another condition shows it', 'ifdef::x[]\n<<a>>\nendif::[]\n\ny\n\nifdef::y[]\n[[a]]x\nendif::[]'], ['only where its condition is not met', 'ifdef::x[]\n<<a>>\nendif::[]\n\ny\n\nifndef::x[]\n[[a]]x\nendif::[]'],
    ['with a number that needs a title nobody shows with it', 'ifdef::x[]\n<<_b_2>>\nendif::[]\n\n== B\n\nifndef::x[]\n== B\nendif::[]'], ['on no page of a chapter', 'ifdef::x[]\n<<preamble>>\nendif::[]'],
  ])('is dead with its name %s, though the text has it', (_, text) => {
    expect(deadLinksOf(text, { start: 'chapter' }, MAIN, () => true).links).toHaveLength(1);
  });

  it.each([
    ['shows it as it is written', 'ifdef::y[]\n[[a]]\n----\nendif::[]\nifdef::x,y[]\n<<a>>\nendif::[]\nifdef::y[]\n----\nendif::[]', 1],
    ['makes a link of it in a listing', 'ifdef::y[]\n[[a]]\n[subs=+macros]\n----\nendif::[]\nifdef::x,y[]\n<<a>>\nendif::[]\nifdef::y[]\n----\nendif::[]', 0],
    ['leads to the page of another file with it', 'ifdef::y[]\n[[a]]x\nendif::[]\nifdef::x,y[]\n\n<<c.adoc#a>>\nendif::[]\nifndef::y[]\ninclude::c.adoc[]\nendif::[]', 1],
  ])('where another condition has the name and %s, %#', (_, text, count) => {
    expect(deadLinksOf(text, { files: { 'c.adoc': 'x' } }, MAIN, () => true).links).toHaveLength(count);
  });

  it.each([['<<c.adoc#q>>', []], ['xref:c.adoc#q[]', []], ['<<c.adoc#gone>>', ['c.adoc#gone']], ['<<d.adoc#q>>', ['d.adoc#q']], ['<<d.adoc>>', ['d.adoc']]])('is on the page of its own reading that includes the file far below: %s', (link, dead) => {
    const text = `[[q]]here\n\nifdef::x[]\nSee ${link}\nendif::[]\n\n${'word\n\n'.repeat(200)}ifdef::x[]\ninclude::c.adoc[]\nendif::[]`;
    expect(deadLinksOf(text, { files: { 'c.adoc': 'x', 'd.adoc': 'x' } }, MAIN, () => false)).toMatchObject({ links: dead.map((target) => ({ target })), isExact: true });
  });

  it('is judged by the numbers of its own reading, also of titles far below that the document has too', () => {
    const far = 'word\n\n'.repeat(500);
    expect(deadLinksOf(`ifndef::x[]\n== A\nendif::[]\n\n${far}ifdef::x[]\n<<_a_2>> <<_a>>\nendif::[]\n\n${far}== A\n\n${far}`, {}, MAIN, () => true).links.map(({ target }) => target)).toEqual(['_a_2']);
  });

  it('finds what the document has far above and below, but not what its own reading leaves out in between', () => {
    const far = 'word\n\n'.repeat(100);
    const text = `= T\n\n[[top]]here [[both]]there\n\n== A\n\n${far}ifndef::x[]\n[[between]]x [[both]]y\nendif::[]\n\n${far}ifdef::x[]\n<<top>> <<both>> <<between>> <<end>> <<preamble>> <<_in_a_cell>> <<_a>>\nendif::[]\n\n${far}[cols="1a"]\n|===\n|\n[discrete]\n== In a cell\n|===\n\n[[end]]x`;
    expect(deadLinksOf(text, {}, MAIN, () => true).links.map(({ target }) => target)).toEqual(['between']);
  });

  it('leads to no title of the document that its own reading leaves out or that has a taken id there', () => {
    expect(deadIn('ifndef::x[]\n[#a]\n== Some Title\nendif::[]\n\nifdef::x[]\n<<Some Title>>\nendif::[]')).toEqual(['Some Title']);
    expect(deadIn('ifdef::x[]\n[[a]]x <<Some Title>>\nendif::[]\n\n[#a]\n== Some Title')).toEqual(['Some Title']);
    expect(deadIn('ifndef::x[]\n[[a]]x\nendif::[]\n\nifdef::x[]\n<<Some Title>>\nendif::[]\n\n[#a]\n== Some Title')).toEqual([]);
  });

  it.each([
    ['an image in a line', 'image:a.png[id=i]', 'i'], ['an image in an item', '* image:a.png[id=i]', 'i'], ['a link in an item', '* https://a.b[x,id=i]', 'i'], ['a title with another prefix', ':idprefix: q-\n\n== A', 'q_a'], ['a title with another separator', ':idseparator: -\n\n== A b', '_a-b'],
    ['a title that gets ids again', 'ifdef::x[]\n:sectids:\nendif::[]\n\n== A', '_a'],
  ])('is alive with the id of its target, %s, also where the texts are not known to have it', (_, target, id) => {
    const text = `${id === '_a' ? ':sectids!:\n\n' : ''}ifdef::x[]\n<<${id}>> <<gone>>\n\n${target}\nendif::[]`;
    expect(deadLinksOf(text, {}, MAIN, () => false)).toMatchObject({ links: [{ target: 'gone' }], isExact: true });
  });

  describe('and that no text is known to have', () => {
    it('takes one reading to the end, as any other', () => {
      const { linesRead, found } = readFor(1, false);
      expect(found).toMatchObject({ links: [{ target: 'gone' }], isExact: true });
      expect(linesRead).toBe(readFor(1, true).linesRead);
      expect(linesRead).toBeLessThan(6500);
    });

    it('stays dead after a fifth of the lines that are read for the others', () => {
      const { linesRead, found } = readFor(60, false);
      expect(found.links).toHaveLength(60);
      expect(found.isExact).toBe(true);
      expect(linesRead).toBeGreaterThan(60_000);
      expect(linesRead).toBeLessThan(70_000);
      const named = readFor(60, true);
      expect(named.linesRead).toBeGreaterThan(4 * linesRead);
      expect(named.found.isExact).toBe(false);
    });
  });

  it('is looked for no further than its name', () => {
    const readings = new DocumentReadings(`ifdef::x[]\n:a: b\n\n<<c>>\nendif::[]\n\n${'word {a}\n\n'.repeat(200)}[[c]]x\n\n${'word {a}\n\n'.repeat(5000)}`, optionsFor());
    readings.own(MAIN);
    const { linesRead } = readings;
    expect(readings.deadLinks(MAIN, () => true)).toEqual({ links: [], isExact: true });
    expect(readings.linesRead - linesRead).toBeLessThan(3000);
  });

  it('is judged by all cells of its own reading where the document has reached a limit', () => {
    const text = `ifndef::x[]\n|===\n${'1000*|a\n'.repeat(101)}|===\nendif::[]\n\n${'word\n\n'.repeat(100)}|===\n3*a|== T\n|===\n\n${'word\n\n'.repeat(100)}ifdef::x[]\n<<_t_2>> <<_t_4>>\nendif::[]`;
    expect(deadIn(text)).toEqual(['_t_4']);
  });

  it('has the values that its own reading sets', () => {
    expect(deadLinksOf('ifdef::x[]\n:k: <<{p}>> <<{q}>>\n:p: a\n\n[[a]]y {k}\nendif::[]', {}, MAIN, () => false).links.map(({ target }) => target)).toEqual(['{q}']);
  });

  it('is judged by the texts alone where no reading of its line is found in time', () => {
    const text = `= T\n\n[[a]]x\n\n|===\n${Array.from({ length: 3000 }, (_, index) => `ifdef::x${index}[]\n| a\nendif::[]\n`).join('')}|===\n\nifdef::y,v[]\nifndef::y[]\n<<a>> <<gone>>\nendif::[]\nendif::[]`;
    const { links, isExact } = deadLinksOf(text);
    expect([links.map(({ target, line }) => [target, line]), isExact]).toEqual([[['gone', text.split('\n').length - 2]], false]);
  });

  it('counts for alive where it takes too long to find out, and that is said', () => {
    const regions = Array.from({ length: 60 }, (_, index) => `ifdef::x${index}[]\n:a: ${index}\n\n<<late>>\nendif::[]\n\n`).join('');
    const { links, isExact } = deadLinksOf(`${regions}<<gone>>\n\n${'word {a}\n\n'.repeat(5000)}`, {}, MAIN, () => true);
    expect([links.map(({ target }) => target), isExact]).toEqual([['gone'], false]);
  });
});
