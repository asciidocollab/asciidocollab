import { DocumentReadings, readStructure, type ConditionAnswers, type DocumentStructure, type ReadOptions } from '../../src/reader';
import type { IncludeAnswer } from '../../src/reader/preprocessor';
import { readAttributeList } from '../../src/reader/attribute-list';
import { includedLines } from '../../src/reader/included-lines';
import { DocumentText } from '../../src/reader/document-text';
import { readPiecesInSteps } from '../../src/reader/pieces';
import { inOneGo, LINES_IN_STEP } from '../../src/reader/steps';
import { FileLines, isSameLine, linesOf, type SourceLine } from '../../src/reader/source-line';
import { compareKeptWithFresh } from './kept-against-fresh';
import { heldInMemory } from './heap';
import { workInSteps } from './pauses';
import { deadLinksOf, MAIN } from './reading';

type Files = Readonly<Record<string, string>>;

const NOTHING: ConditionAnswers = new Map();

/** So many harmless lines, of which every other one is blank. */
const lines = (count: number, word = 'word'): string => Array.from({ length: count }, (_, index) => (index % 2 === 0 ? `${word} ${index}\n` : '\n')).join('');

const optionsFor = (files: Files, others: Partial<ReadOptions> = {}): ReadOptions => ({
  file: MAIN, resolveInclude: (target, _, open): IncludeAnswer => (files[target] === undefined || open.has(target) ? 'missing' : { file: target, content: files[target] }), ...others,
});

const titlesIn = ({ events }: DocumentStructure): string[] => events.flatMap((event) => (event.type === 'heading' ? [event.title] : []));

/** Reads some versions of a book one after the other. The last one has to be what it is when it is read alone. */
function lastOf(versions: readonly Files[], others: Partial<ReadOptions> = {}): { readonly readings: DocumentReadings; readonly reading: DocumentStructure } {
  let readings: DocumentReadings | null = null;
  for (const files of versions) {
    readings = new DocumentReadings(files[MAIN], optionsFor(files, others), readings);
    const { answers, ...reading } = readings.read(NOTHING, true);
    expect(answers).toBe(NOTHING);
    expect(reading).toEqual(readStructure(files[MAIN], optionsFor(files, others)));
  }
  if (readings === null) throw new Error('There is no version.');
  return { readings, reading: readings.read(NOTHING, true) };
}

const long = lines(2000);

const withAllKinds = (added: string): string => `= T\n\n== First\n\n${added}${long}\n== Below [[id]]\n\n----\ncode\n----\n\n:a: b\n\nifdef::x[]\nleft out\nendif::[]\n\nifndef::x[]\nread\nendif::[]\n\ninclude::a.adoc[]\n\n${long}`;

const withOpenInclude = (added: string): string => `${long}\ninclude::a.adoc[]\n${added}more\n\n${long}`;

const withItself = (added: string): string => `${lines(300)}\ninclude::${MAIN}[]\n\n${added}${lines(300)}`;

/** Lets a file be included a few times although it is open. */
const deep = (files: Files): Partial<ReadOptions> => ({ resolveInclude: (target, _, open) => (open.size > 3 ? 'missing' : { file: target, content: files[target] }) });

const bookOf = (count: number): string => Array.from({ length: count }, (_, index) => `include::c${index}.adoc[]\n`).join('\n');

const bookFiles = (typed: string): Files => ({ ...Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`c${index}.adoc`, `== C${index}\n\n${lines(100)}`])), 'c30.adoc': `== C30\n\n${lines(50)}${typed}\n\n${lines(50)}`, [MAIN]: bookOf(60) });

const withEntry = (entry: string): string => `${entry}\n\n${lines(300)}\ninclude::a.adoc[]\n\n${lines(2000)}`;

const withFileBelow = (below: string): Files => ({ 'a.adoc': '== A', 'b.adoc': below });

const withUnknown = (top: string, end = 'z'): string => `${top}\n\n${lines(100)}\ninclude::a.adoc[]\n\n* a\n+\n${lines(100)}${end}`;

const inTheMiddle = (text: string): string => `${long.slice(0, 9000)}\n\n${text}\n\n${long.slice(9000)}`;

/** A document that is one region from its first line on. */
const inRegion = (typed: string, end: string): string => `ifndef::x[]\n${inTheMiddle(typed)}\n${end}\n\n${long}`;

const withFootnotes = (top: string, middle: string): Files => ({ [MAIN]: `== A footnote:${top}[note]\n\n${inTheMiddle(`== ${middle} footnote:q[]`)}\n== Below footnote:q[]\n` });

const madeIds = (files: readonly Files[]): string[] => lastOf(files).reading.events.flatMap((event) => (event.type === 'heading' ? [event.madeId?.id ?? ''] : []));

/** Entries of which each has a longer value than the one above it. */
const growing = (count: number): string => `:a: b\n${':a: {a}b\n'.repeat(count)}\n`;

/** A book with three places that have a value. */
const book = (above: string, between: string): Files => ({ [MAIN]: `= T\n\n${lines(100)}\n${above}${lines(100)}\n{x}\n\n${between}{x}\n\n${lines(100)}\n{x}\n` });

describe('a document that is read again after a change', () => {
  it('is read again only around the change', () => {
    const { readings } = lastOf([{ [MAIN]: inTheMiddle('one') }, { [MAIN]: inTheMiddle('two') }]);
    expect(readings.linesRead).toBeGreaterThan(0);
    expect(readings.linesRead).toBeLessThan(200);
  });

  it('is read again only around the change where all of it stands under one condition', () => {
    for (const end of ['endif::[]', '']) {
      const { readings, reading } = lastOf([{ [MAIN]: inRegion('one', end) }, { [MAIN]: inRegion('two\n\nmore', end) }]);
      expect(readings.linesRead).toBeLessThan(200);
      expect(reading.readRegions.map(({ place, end: last }) => [place.line, last !== null])).toEqual([[1, end !== '']]);
    }
  });

  it('is not read again where nothing has changed', () => {
    expect(lastOf([{ [MAIN]: long }, { [MAIN]: long }]).readings.linesRead).toBe(0);
  });

  it('has the warnings of lines that are left out as an entry there makes them now', () => {
    const book = `ifdef::x[]\n:a: one\n\n<<one>> <<two>>\nendif::[]\n\n${lines(1000, '{a}')}\n[[{a}]]x\n`;
    const before = new DocumentReadings(book, optionsFor({}));
    const deadIn = (readings: DocumentReadings): string[] => deadLinksOf(readings, MAIN, () => false).links.map(({ target }) => target);
    expect(deadIn(before)).toEqual(['two']);
    expect(deadIn(new DocumentReadings(book.replace(':a: one', ':a: two'), optionsFor({}), before))).toEqual(['one']);
  });

  it('knows the footnotes far above it by their ids', () => {
    expect(madeIds([withFootnotes('q', 'B'), withFootnotes('q', 'C')])).toEqual(['_a_1', '_c_1', '_below_1']);
    expect(madeIds([withFootnotes('q', 'B'), withFootnotes('z', 'B')])).toEqual(['_a_1', '_b_q', '_below_q']);
  });

  it('has what stands below new lines further down, without reading it again', () => {
    const { readings, reading } = lastOf([{ [MAIN]: withAllKinds(''), 'a.adoc': 'x' }, { [MAIN]: withAllKinds('== New\n\nmore\n\n'), 'a.adoc': 'x' }]);
    expect(readings.linesRead).toBeLessThan(200);
    expect(titlesIn(reading)).toEqual(['T', 'First', 'New', 'Below']);
  });

  it('has the images, and the regions of repeated cells, further down as well', () => {
    const files = { 'a.adoc': 'ifdef::x[]\none\nendif::[]\n', 'b.adoc': 'ifdef::x[]\ntwo\nendif::[]\n' };
    const below = `image::a.png[]\n\n|===\n2*a|ifdef::x[]\nword\n|===\n\ninclude::a.adoc[]\n\ninclude::b.adoc[]\n\n${long}`;
    const { readings, reading } = lastOf(['', 'new\n\nlines\n\n'].map((added) => ({ ...files, [MAIN]: `${added}${long}\n${below}` })));
    expect(readings.linesRead).toBeLessThan(300);
    expect(reading.skippedRegions.map(({ place }) => place.file)).toEqual([MAIN, 'a.adoc', 'b.adoc']);
  });

  it('is read to the end when a new line makes something else of all below it, and has the rest back when the line goes', () => {
    const { readings, reading } = lastOf([{ [MAIN]: `${long}\n== Below` }, { [MAIN]: `----\n${long}\n== Below` }]);
    expect(titlesIn(reading)).toEqual([]);
    expect(readings.linesRead).toBeGreaterThan(2000);
    expect(titlesIn(lastOf([{ [MAIN]: `${long}\n== Below` }, { [MAIN]: `----\n${long}\n== Below` }, { [MAIN]: `${long}\n== Below` }]).reading)).toEqual(['Below']);
  });

  it.each([
    ['an attribute', ':a: 1\n\n', `${long}\nifdef::a[== Below]`, ['Below'], []], ['a level offset', ':leveloffset: 1\n\n', `${long}\n== Below`, ['Below'], ['Below']],
    ['the doctype', ':doctype: book\n\n', `${long}\n= Part`, ['Part'], ['Part']], ['a counter in a text', '{counter:a}\n\n', `${long}\n{counter:a}\n\nifdef::a[== Below]`, [], []],
    ['a section', '== One\n\n', `${long}\n[abstract]\n== Below`, ['One', 'Below'], ['Below']],
  ])('knows %s that is new above lines that have not changed', (_, added, below, now, before) => {
    expect(titlesIn(lastOf([{ [MAIN]: `x\n\n${added}${below}` }, { [MAIN]: `x\n\n${below}` }]).reading)).toEqual(before);
    expect(titlesIn(lastOf([{ [MAIN]: `x\n\n${below}` }, { [MAIN]: `x\n\n${added}${below}` }]).reading)).toEqual(now);
  });

  it('has no preamble any more where a section is put above its text', () => {
    const [before, now] = ['', '== A\n\n'].map((added) => ({ [MAIN]: `= T\n\n${added}${long}\n== Below` }));
    expect(lastOf([before]).reading.hasPreamble).toBe(true);
    expect(lastOf([before, now]).reading.hasPreamble).toBe(false);
    expect(lastOf([now, before]).reading.hasPreamble).toBe(true);
  });

  it('reads a line that is put in between an include and the lines behind it', () => {
    lastOf([{ [MAIN]: withOpenInclude(''), 'a.adoc': `${lines(200)}open` }, { [MAIN]: withOpenInclude('* item\n'), 'a.adoc': `${lines(200)}open` }]);
  });

  it('reads an included file again when its text is another one, comes or goes', () => {
    const text = `${long}\ninclude::a.adoc[]\n\n${long}`;
    const { readings, reading } = lastOf([{ [MAIN]: text, 'a.adoc': `${long}\n== Old` }, { [MAIN]: text, 'a.adoc': `${long}\n== New\n\n${long}` }]);
    expect(titlesIn(reading)).toEqual(['New']);
    expect(readings.linesRead).toBeLessThan(4500);
    expect(titlesIn(lastOf([{ [MAIN]: text, 'a.adoc': '== Old' }, { [MAIN]: text }, { [MAIN]: text, 'a.adoc': '== Again' }]).reading)).toEqual(['Again']);
  });

  it('knows where its text stands when an option of the include takes the place of blanks in the file', () => {
    const body = lines(201);
    lastOf([{ [MAIN]: 'include::a.adoc[indent=2]', 'a.adoc': `${body}\nbb <<x>>\n` }, { [MAIN]: 'include::a.adoc[]', 'a.adoc': `${body}\n  bb <<x>>\n` }]);
    lastOf([{ [MAIN]: 'include::a.adoc[]', 'a.adoc': `${body}\n  bb <<x>>\n` }, { [MAIN]: 'include::a.adoc[indent=2]', 'a.adoc': `${body}\nbb <<x>>\n` }]);
  });

  it('is read as a whole where it includes itself', () => {
    const [before, now] = [{ [MAIN]: withItself('') }, { [MAIN]: withItself('== New\n\n') }];
    const older = new DocumentReadings(before[MAIN], optionsFor(before, deep(before)));
    older.read(NOTHING, true);
    const reading = new DocumentReadings(now[MAIN], optionsFor(now, deep(now)), older).read(NOTHING, true);
    expect(reading).toEqual({ ...readStructure(now[MAIN], optionsFor(now, deep(now))), answers: NOTHING });
  });

  it('is read as a whole when its front matter is another one', () => {
    const attributes = new Map([['skip-front-matter', '']]);
    const { readings, reading } = lastOf([{ [MAIN]: `---\na: 1\n---\n${long}\nifeval::["{front-matter}" == "a: 2"]\n== Below\nendif::[]` }, { [MAIN]: `---\na: 2\n---\n${long}\nifeval::["{front-matter}" == "a: 2"]\n== Below\nendif::[]` }], { attributes });
    expect(titlesIn(reading)).toEqual(['Below']);
    expect(readings.linesRead).toBeGreaterThan(2000);
  });

  it('is read again for a line that was looked at in vain in the first section of a man page', () => {
    const top = '= cmd(1)\n:doctype: manpage\n\n== NAME\n\n';
    lastOf([{ [MAIN]: `${top}ifdef::x[----]\n${lines(100)}` }, { [MAIN]: `${top}====\n${lines(100)}` }]);
  });

  it('is read from the first line once a limit was reached, as what is left out depends on all above it', () => {
    const body = (includes: string): string => `${lines(200)}\n${includes}${lines(200)}\n${'include::a.adoc[]\n\n'.repeat(9999)}\n== Last\n\ninclude::z.adoc[]\n`;
    const files = { 'a.adoc': 'x', 'z.adoc': '== In z' };
    expect(titlesIn(lastOf([{ ...files, [MAIN]: body('include::a.adoc[]\n\n') }, { ...files, [MAIN]: body('') }]).reading)).toEqual(['Last', 'In z']);
    expect(titlesIn(lastOf([{ ...files, [MAIN]: `${lines(200)}\n== Last` }, { ...files, [MAIN]: `${lines(200)}\n${'include::a.adoc[]\n\n'.repeat(10_000)}== Last\n\ninclude::z.adoc[]` }]).reading)).toEqual(['Last']);
  });

  it('is read from the first line once its files were too large', () => {
    const text = `${lines(200)}\ninclude::a.adoc[]\n\n${lines(200)}\ninclude::b.adoc[]\n\n${lines(200)}\ninclude::z.adoc[]\n`;
    const files = { [MAIN]: text, 'b.adoc': `// ${'x'.repeat(9e6)}`, 'z.adoc': '== In z' };
    const large = { ...files, 'a.adoc': `// ${'x'.repeat(9e6)}\n\n${lines(100)}` };
    const small = { ...files, 'a.adoc': `// x\n\n${lines(100)}` };
    expect(titlesIn(lastOf([large, small, { ...small, 'a.adoc': 'y' }]).reading)).toEqual(['In z']);
  });

  it('has the values of its places as far down as a reading of now keeps them', () => {
    const isKept = ({ reading }: ReturnType<typeof lastOf>): boolean[] => reading.markup.flatMap(({ uses = [] }) => uses.map((use) => 'value' in use));
    expect(isKept(lastOf([book('', ''), book(growing(2900), '')]))).toEqual([false, false, false]);
    expect(isKept(lastOf([book(growing(2900), ''), book('', '')]))).toEqual([true, true, true]);
    expect(isKept(lastOf([book(growing(2000), growing(10)), book(growing(2000), growing(2200))]))).toEqual([true, false, false]);
    expect(isKept(lastOf([book(growing(2000), growing(2200)), book(growing(20), growing(2200))]))).toEqual([true, true, true]);
    expect(isKept(lastOf([book(growing(20), growing(2200)), book(growing(2000), growing(2200))]))).toEqual([true, false, false]);
  });

  it('is not made of pieces of a document that starts in another way', () => {
    const text = `${lines(300)}\nifdef::a[== Below]`;
    const before = new DocumentReadings(text, optionsFor({}));
    before.read(NOTHING, true);
    for (const [others, count] of [[{ attributes: new Map([['a', '']]) }, 1], [{ locked: new Set(['a']) }, 0], [{ unset: new Set(['sectids']) }, 0], [{ start: 'chapter' }, 0]] as const) {
      const readings = new DocumentReadings(text, optionsFor({}, others), before);
      expect(titlesIn(readings.read(NOTHING, true))).toHaveLength(count);
      expect(readings.linesRead).toBeGreaterThanOrEqual(300);
    }
  });
});

describe('wherever a document is cut into pieces', () => {
  const included = `// c\n\n${lines(150)}`;
  const nested = (word: string): string => `${word}\n\n${lines(70)}\ninclude::a.adoc[]\n\n${lines(70)}`;

  it.each<readonly [string, (top: string) => Files, (top: string) => Files]>([
    ['a file is open that has shown nothing yet', (top) => ({ [MAIN]: `:leveloffset: 1\n\nx\n\n${top}\ninclude::a.adoc[]`, 'a.adoc': included }), (top) => ({ [MAIN]: `:leveloffset: 1\n\ny\n\n${top}\ninclude::a.adoc[]`, 'a.adoc': included })],
    ['the level of such a file is another one', (top) => ({ [MAIN]: `:leveloffset: 1\n\n${top}\ninclude::a.adoc[]`, 'a.adoc': included }), (top) => ({ [MAIN]: `:leveloffset: 2\n\n${top}\ninclude::a.adoc[]`, 'a.adoc': included })],
    ['another file was included above', (top) => ({ [MAIN]: `include::a.adoc[]\n\n${top}\ninclude::a.adoc[]`, 'a.adoc': 'a', 'b.adoc': 'a' }), (top) => ({ [MAIN]: `include::b.adoc[]\n\n${top}\ninclude::a.adoc[]`, 'a.adoc': 'a', 'b.adoc': 'a' })],
    ['a file in a file has not changed', (top) => ({ [MAIN]: `${top}\ninclude::b.adoc[]`, 'a.adoc': included, 'b.adoc': nested('x') }), (top) => ({ [MAIN]: `${top}\ninclude::b.adoc[]`, 'a.adoc': included, 'b.adoc': nested('y') })],
    ['a line has lost some of its blanks', (top) => ({ [MAIN]: `x\n\n${top}\ninclude::a.adoc[indent=0]`, 'a.adoc': '\t a <<x>>\n\t\n\t b\n'.repeat(60) }), (top) => ({ [MAIN]: `y\n\n${top}\ninclude::a.adoc[indent=0]`, 'a.adoc': '\t a <<x>>\n\t\n\t b\n'.repeat(60) })],
    ['an entry with an image is the last line in a block', (top) => ({ [MAIN]: `x\n\n${top}\n====\n:w: image:a.png[]\n====\n\n${top}` }), (top) => ({ [MAIN]: `y\n\n${top}\n====\n:w: image:a.png[]\n====\n\n${top}` })],
    ['a region is open', (top) => ({ [MAIN]: `x\n\nifndef::x[]\n${top}\nendif::[]\n\n${top}` }), (top) => ({ [MAIN]: `y\n\nz\n\nifndef::x[]\n${top}\nendif::[]\n\n${top}` })],
    ['the region that is open asks for something else', (top) => ({ [MAIN]: `ifndef::x[]\n${top}\nendif::[]\n\n${top}` }), (top) => ({ [MAIN]: `ifndef::y[]\n${top}\nendif::[]\n\n${top}` })],
    ['there is a region where there was none', (top) => ({ [MAIN]: `x\n${top}\nifndef::x[]\nendif::[]\n\n${top}` }), (top) => ({ [MAIN]: `ifndef::x[]\n${top}\nendif::[]\n\n${top}` })],
    ['a region ends with another name', (top) => ({ [MAIN]: `ifndef::x[]\n${top}\nendif::x[]\n\n${top}` }), (top) => ({ [MAIN]: `ifndef::x[]\n${top}\nendif::y[]\n\n${top}` })],
    ['a region is open in a file, and one around it', (top) => ({ [MAIN]: `ifndef::x[]\n${top}\ninclude::a.adoc[]\n\nx\nendif::[]`, 'a.adoc': `ifndef::y[]\n${included}` }), (top) => ({ [MAIN]: `y\n\nifndef::x[]\n${top}\ninclude::a.adoc[]\n\nx\nendif::[]`, 'a.adoc': `ifndef::y[]\n${included}` })],
    ['there was no text at all', () => ({ [MAIN]: '' }), (top) => ({ [MAIN]: top })],
    ['a region is left out in what was looked at in vain', (top) => ({ [MAIN]: `= cmd(1)\n:doctype: manpage\n\n${top}`, 'a.adoc': 'a' }), (top) => ({ [MAIN]: `= cmd(1)\n:doctype: manpage\n\n== NAME\n\nifdef::x[]\ninclude::a.adoc[]\nendif::[]\n\n${top}`, 'a.adoc': 'a' })],
  ])('it is right after a change when %s', (_, before, now) => {
    for (let count = 50; count < 140; count++) lastOf([before(lines(count)), now(lines(count)), before(lines(count))]);
  });

  it('knows what stood below an include in a file whose text is not known', () => {
    const others: Partial<ReadOptions> = { resolveInclude: (target) => (target === 'a.adoc' ? { file: target, content: `== A\n\ninclude::u.adoc[]\n\n${lines(150)}` } : 'unavailable') };
    for (const [one, other] of [['x', 'y'], ['include::u.adoc[]', 'y'], ['x', 'x\n\nx']]) lastOf([{ [MAIN]: withUnknown(one) }, { [MAIN]: withUnknown(other) }, { [MAIN]: withUnknown(one) }, { [MAIN]: withUnknown(one, '* a') }], others);
  });

  it('is right without any include that can be found', () => {
    const [before, now] = [new DocumentReadings(`x\n\n${lines(200)}`, { file: MAIN }), `y\n\n${lines(200)}\ninclude::a.adoc[]`];
    before.read(NOTHING, true);
    expect(new DocumentReadings(now, { file: MAIN }, before).read(NOTHING, true)).toEqual({ ...readStructure(now, { file: MAIN }), answers: NOTHING });
    const inPieces = inOneGo(readPiecesInSteps(new DocumentText(MAIN, now, false), { file: MAIN }, null));
    expect(inOneGo(readPiecesInSteps(new DocumentText(MAIN, now, false), { file: MAIN }, inPieces)).linesRead).toBe(0);
  });
});

/** Reads the book up to the chapter somebody types in. */
function readOne(typed: string, before: DocumentReadings | null, times = 1): DocumentReadings {
  const readings = new DocumentReadings(bookOf(60), optionsFor(bookFiles(typed)), before);
  readings.read(NOTHING, true, { file: 'c30.adoc', times });
  return readings;
}

describe('a document that is read up to a file', () => {
  it('is read no further, and not again above it', () => {
    const first = readOne('', null);
    expect(first.linesRead).toBeGreaterThan(3000);
    expect(first.linesRead).toBeLessThan(3500);
    const second = readOne('== Typed', first);
    expect(second.linesRead).toBeLessThan(400);
    expect(titlesIn(second.read(NOTHING, true, { file: 'c30.adoc', times: 1 }))).toContain('Typed');
  });

  it('is read to the end where the file is not included that often', () => {
    expect(readOne('', null, 2).linesRead).toBeGreaterThan(6000);
  });

  it('goes on from a reading of all of it, and takes one of the same text as it is', () => {
    const whole = new DocumentReadings(bookOf(60), optionsFor(bookFiles('')));
    const reading = whole.read(NOTHING, true);
    const { linesRead } = whole;
    expect(whole.read(NOTHING, true, { file: 'c30.adoc', times: 1 })).toBe(reading);
    expect(whole.linesRead).toBe(linesRead);
    expect(readOne('== Typed', whole).linesRead).toBeLessThan(400);
  });

  it('stops as well where an entry above has not changed the line it stops at', () => {
    const until = { file: 'a.adoc', times: 1 };
    const texts = { 'a.adoc': '== A' };
    const first = new DocumentReadings(withEntry(':b: 1'), optionsFor(texts));
    first.read(NOTHING, true);
    const second = new DocumentReadings(withEntry(':b: 2'), optionsFor(texts), first);
    expect(titlesIn(second.read(NOTHING, true, until))).toEqual(['A']);
    expect(second.linesRead).toBeLessThan(500);
  });

  it.each([60, 61, 62, 63, 64, 65, 66])('stops at once where only what stands below the file has changed (%i)', (count) => {
    const until = { file: 'a.adoc', times: 1 };
    const text = `${lines(count)}\ninclude::a.adoc[]\n\nbelow\n\ninclude::b.adoc[]\n\n${lines(300)}`;
    const first = new DocumentReadings(text, optionsFor(withFileBelow('one')));
    first.read(NOTHING, true);
    const second = new DocumentReadings(text, optionsFor(withFileBelow('two')), first);
    const fresh = new DocumentReadings(text, optionsFor(withFileBelow('two'))).read(NOTHING, true, until);
    const { attributes, lines: kinds } = second.read(NOTHING, true, until);
    expect([attributes, kinds.get('a.adoc')]).toEqual([fresh.attributes, ['title']]);
    expect(second.linesRead).toBeLessThan(200);
  });

  it('is read on for another setting in which the file comes once more', () => {
    const main = '* a\n\ninclude::c.adoc[]\n\ntext\n\nmore\n\nifdef::x[]\n:part: b\n\n== Between\n\ninclude::c.adoc[]\nendif::[]\n';
    const readings = new DocumentReadings(main, optionsFor({ 'c.adoc': '== H\n\nifndef::part[]\nleft\nendif::[]\n' }));
    readings.read(NOTHING, true, { file: 'c.adoc', times: 1 });
    expect(titlesIn(readings.read(new Map([['x', true]]), true, { file: 'c.adoc', times: 2 }))).toEqual(['H', 'Between', 'H']);
  });

  it('has all lines of a file that ends with an include of a file that is missing', () => {
    const texts = { 'a.adoc': '== A\n\ninclude::gone.adoc[]' };
    const text = `include::a.adoc[]\nmore\n\n${lines(200)}`;
    const reading = new DocumentReadings(text, optionsFor(texts)).read(NOTHING, true, { file: 'a.adoc', times: 1 });
    expect(reading.lines.get('a.adoc')).toEqual(readStructure(text, optionsFor(texts)).lines.get('a.adoc'));
  });
});

/** A title that the render replaces before the text above it. */
const lateTitle = (text: string): string => `[id=]\n== S ${text}`;
const inCell = (text: string): string => `|===\na|${text}\n|===`;
/** A table that repeats a cell very often. */
const copiesBetween = (bar: string): string => `${bar}===\n${`1000*${bar}{counter:n}\n`.repeat(60)}${bar}===`;
const UP_TO_A = { file: 'a.adoc', times: 1 };
const withFileAbove = (below: string): string => `include::a.adoc[]\n\n${lines(300)}\n${below}\n`;
const valueOfX = ({ markup }: DocumentStructure): string | null | undefined => markup.flatMap(({ uses = [] }) => uses).find(({ name }) => name === 'x')?.value;
/** How many lines are read for a text, and how many it has. */
const linesReadOf = (below: string, before: DocumentReadings | null = null): { readonly readings: DocumentReadings; readonly times: number } => {
  const text = `:x: 1\n\n${lines(400)}\n${below}\n`;
  const readings = new DocumentReadings(text, optionsFor({}), before);
  readings.read(NOTHING, true);
  return { readings, times: readings.linesRead / new DocumentText(MAIN, text, false).lines.length };
};

describe('what the render carries out before the text', () => {
  it.each([
    'text', lateTitle('S'), lateTitle('{x}'), lateTitle('{set:x:1}'), inCell('text'), inCell('{set:x:2}'), '{counter:x}',
  ])('takes no second reading where it leaves the attributes as they are: %j', (below) => {
    expect(linesReadOf(below).times).toBe(1);
  });

  it.each([lateTitle('{set:x:2}'), inCell('{counter:x}'), `${lateTitle('{set:x:2}{set:y:{x}}')}\n\n${inCell('{counter:x}')}\n\n[id=]\n.T {counter:x}\nimage::a.png[]`])('takes one more reading where it leaves others: %j', (below) => {
    expect(linesReadOf(below).times).toBe(2);
  });

  it('has the limits of a document of its own each time', () => {
    const image = '[id=]\n.T {set:x:A}\nimage::a.png[]';
    for (const text of [`{x}\n\n${copiesBetween('|')}\n\n* {n}\n\n${image}`, `${inCell(`{x}\n\n${copiesBetween('!')}\n\n${image}`)}\n\n:y: {n}`]) {
      const { events, markup } = readStructure(text, optionsFor({}));
      const uses = [...events, ...markup].flatMap((one) => ('uses' in one ? one.uses ?? [] : [])).filter(({ kind }) => kind === 'reference');
      expect(new Map(uses.map(({ name, value }) => [name, value]))).toEqual(new Map([['x', 'A'], ['n', '60000']]));
    }
  });

  it('takes a few lines after a change that leaves it as it is', () => {
    const { readings } = linesReadOf(`${lateTitle('{set:x:2}')}\n\none`);
    expect(linesReadOf(`${lateTitle('{set:x:2}')}\n\ntwo`, readings).times).toBeLessThan(0.3);
  });

  it('takes less than two readings after a change that leaves something else', () => {
    const first = linesReadOf(lateTitle('{set:x:2}'));
    const second = linesReadOf(lateTitle('{set:x:B}'), first.readings);
    expect(second.readings.read(NOTHING, true).attributes.get('x')).toBe('1');
    expect(second.times).toBeGreaterThan(0.9);
    expect(second.times).toBeLessThan(2);
  });

  it('is not known to a reading that stops above it, without a complete one', () => {
    const options = optionsFor({ 'a.adoc': '{x}' });
    expect(valueOfX(new DocumentReadings(withFileAbove(lateTitle('{set:x:A}')), options).read(NOTHING, true, UP_TO_A))).toBeNull();
    expect(valueOfX(new DocumentReadings(withFileAbove(lateTitle('{set:x:A}')), options).read(NOTHING, true))).toBe('A');
  });

  it('is for a reading that stops above it what the last complete one has found, for the same setting', () => {
    const options = optionsFor({ 'a.adoc': '{x}' });
    let readings = new DocumentReadings(withFileAbove(`one\n\n${lateTitle('{set:x:A}')}`), options);
    readings.read(NOTHING, true);
    for (const typed of ['two', 'three']) {
      readings = new DocumentReadings(withFileAbove(`${typed}\n\n${lateTitle('{set:x:B}')}`), options, readings);
      expect(valueOfX(readings.read(NOTHING, true, UP_TO_A))).toBe('A');
      expect(valueOfX(readings.read(new Map([['z', true]]), true, UP_TO_A))).toBeNull();
    }
    readings.read(NOTHING, true);
    expect(valueOfX(new DocumentReadings(withFileAbove('four'), options, readings).read(NOTHING, true, UP_TO_A))).toBe('B');
    const others = { ...options, attributes: new Map([['x', 'C']]) };
    expect(valueOfX(new DocumentReadings(withFileAbove('four'), others, readings).read(NOTHING, true, UP_TO_A))).toBe('C');
  });

  it('is found with one more reading of a cell that has such a title, and never for a cell in a cell', () => {
    const blocks = 100;
    const workFor = (late: string, isNested: boolean): number => {
      const text = `${lines(2 * blocks)}\n${late}`;
      const document = new DocumentText(MAIN, inCell(isNested ? `!===\na!${text}\n!===` : text), false);
      return workInSteps(readPiecesInSteps(document, optionsFor({}), null)).reduce((sum, some) => sum + some, 0);
    };
    /** How often the blocks of the cell are read once more than without the title. */
    const timesMore = (late: string, isNested = false): number => Math.round((workFor(lateTitle(late), isNested) - workFor('text', isNested)) / blocks);
    expect([timesMore('S'), timesMore('{set:y:2}')]).toEqual([0, 1]);
    expect([timesMore('S', true), timesMore('{set:y:2}', true)]).toEqual([0, 0]);
    // For the counter the document is read once more, and in it the cell twice again.
    expect(workFor(lateTitle('{set:y:2}{counter:x}'), false)).toBe(2 * workFor(lateTitle('{set:y:2}'), false));
    expect(workFor(lateTitle('{set:y:2}{counter:x}'), true)).toBe(2 * workFor(lateTitle('{set:y:2}'), true));
  });
});

/** An image with an id whose title a cell looks up, below another id under a condition. */
const withTitle = (first: string): string => `${lines(200)}\n${first}ifdef::x[== With x]\n\n${lines(200)}\n[#i]\n.T {counter:n}\nimage::a.png[]\n\n|===\na|b\n|===\n\n:y: {n}\n\n${lines(2000)}`;

describe('a document that is read in another setting', () => {
  const text = `${lines(2000)}\nifdef::x[== With x]\n\n${lines(2000)}`;

  it('takes over what never asked for it', () => {
    const readings = new DocumentReadings(text, optionsFor({}));
    readings.read(NOTHING, true);
    const { linesRead } = readings;
    expect(titlesIn(readings.read(new Map([['x', true]]), true))).toEqual(['With x']);
    expect(readings.linesRead - linesRead).toBeLessThan(200);
    expect(readings.read(new Map([['x', true]]), true)).toBe(readings.read(new Map([['x', true]]), true));
  });

  it.each([['', '2'], ['\n[[a]]\n', '1']])('reads the title of an image again that another id above it makes something else of: %j', (above, expected) => {
    const readings = new DocumentReadings(withTitle(above), optionsFor({}));
    expect(readings.read(NOTHING, true).attributes.get('y')).toBe(expected);
    const { linesRead } = readings;
    for (const answer of [true, false]) expect(readings.read(new Map([['x', answer]]), true).attributes.get('y')).toBe(answer ? '1' : expected);
    if (expected === '1') expect(readings.linesRead - linesRead).toBeLessThan(300);
    for (const [other, count] of [['', '2'], ['\n[[b]]\n', '1']]) {
      const changed = new DocumentReadings(withTitle(other), optionsFor({}), readings);
      expect(changed.read(NOTHING, true).attributes.get('y')).toBe(count);
      expect(changed.read(new Map([['x', true]]), true).attributes.get('y')).toBe('1');
    }
  });

  it('goes on in the middle of an included file', () => {
    const readings = new DocumentReadings(`include::a.adoc[]\n\n${lines(200)}`, optionsFor({ 'a.adoc': text }));
    readings.read(NOTHING, true);
    const { linesRead } = readings;
    expect(titlesIn(readings.read(new Map([['x', true]]), true))).toEqual(['With x']);
    expect(readings.linesRead - linesRead).toBeLessThan(200);
  });

  it('has its own attributes at the end', () => {
    const readings = new DocumentReadings(':a: 1\n:b: 2\n\nx', optionsFor({}));
    const answers: ConditionAnswers = new Map<string, boolean | string>([['a', false], ['b', true], ['c', 'v'], ['1 == 2', true], ['sp', 'x']]);
    const { attributes, shownAttributes } = readings.read(answers, true);
    expect([attributes.has('a'), attributes.get('b'), attributes.get('c'), attributes.has('1 == 2')]).toEqual([false, '', 'v', false]);
    expect(shownAttributes.get('c')).toBe('v');
    expect(readings.read(answers, false).attributes.get('a')).toBe('1');
    expect(readStructure(':a: 1', { file: MAIN, answersAreAttributes: true }).attributes.get('a')).toBe('1');
  });

  it('has cells that are told the same', () => {
    const text = '|===\na|text\n\nifdef::compat-mode[== Old]\n|===';
    const titlesWith = (above: string, isSet: boolean): string[] => titlesIn(new DocumentReadings(`${above}${text}`, optionsFor({})).read(new Map([['compat-mode', isSet]]), true));
    expect([titlesWith('', true), titlesWith(':compat-mode:\n\n', true), titlesWith(':compat-mode:\n\n', false)]).toEqual([['Old'], ['Old'], []]);
  });

  it('is a book where it is told so', () => {
    const readings = new DocumentReadings('= T\n\ntext', optionsFor({}));
    expect([readings.read(new Map([['doctype', 'book']]), true).hasPreamble, readings.read(NOTHING, true).hasPreamble]).toEqual([true, false]);
  });
});

describe('a line', () => {
  const [line] = linesOf('some text', MAIN);

  it.each<readonly [string, Partial<SourceLine>, boolean]>([
    ['nothing', {}, true], ['its text', { text: 'x' }, false], ['its file', { file: 'a.adoc' }, false], ['its place', { from: 1 }, false], ['its number', { number: 2 }, false], ['the blanks put in front of it', { added: 2 }, false],
    ['the characters it stands for', { span: 3 }, false], ['what was taken out of it', { gaps: [3] }, false], ['the time its file was included', { repeat: 1 }, false],
  ])('is the same or not where another one differs in %s', (_, change, expected) => {
    expect(isSameLine(line, { ...line, ...change })).toBe(expected);
    expect(isSameLine({ ...line, ...change }, line)).toBe(expected);
  });

  it('is the same by its text alone where the reader has put it in', () => {
    expect(isSameLine({ ...line, file: null }, { ...line, file: null, number: 7 })).toBe(true);
    expect([isSameLine(null, line), isSameLine(line, null), isSameLine(null, null)]).toEqual([false, false, true]);
    expect(isSameLine({ ...line, gaps: [3, 4] }, { ...line, gaps: [3, 5] })).toBe(false);
  });
});

describe('the lines of included files', () => {
  it('are found once in a text, and again where the text is another one', () => {
    const files = new FileLines();
    const tagged = '// tag::t[]\na \n// end::t[]\nb\r\nc\n';
    const taken = (content: string, written: string, trims = true): readonly SourceLine[] => includedLines(content, 'a.adoc', trims, readAttributeList(written), files);
    const all = files.of(tagged, 'a.adoc');
    expect(files.of(tagged, 'a.adoc')).toBe(all);
    for (const [written, texts] of [['tag=t', ['a']], ['lines=2', ['a']], ['lines=4..5', ['b', 'c']], ['', ['// tag::t[]', 'a', '// end::t[]', 'b', 'c']]] as const) {
      expect([taken(tagged, written), taken(tagged, written)].map((lines) => lines.map(({ text }) => text))).toEqual([texts, texts]);
    }
    expect(taken(tagged, 'lines=2', false).map(({ text }) => text)).toEqual(['a ']);
    expect(taken('// tag::t[]\nz', 'tag=t').map(({ text }) => text)).toEqual(['z']);
    // What an attribute asks for is not taken for something else that was looked for.
    expect(taken(tagged, 'lines=true').map(({ text }) => text)).toEqual([]);
    files.clear();
    expect(files.of(tagged, 'a.adoc')).not.toBe(all);
  });
});

describe('the steps of a long reading', () => {
  it('let something else run after some thousand lines', () => {
    const work = workInSteps(readPiecesInSteps(new DocumentText(MAIN, lines(20_000), false), optionsFor({}), null));
    // Each line counts but the blank one at the end, and each of the 10,000 paragraphs.
    expect(work.reduce((sum, some) => sum + some, 0)).toBe(29_999);
    expect(work).toHaveLength(8);
    for (const some of work.slice(0, -1)) expect(some).toBeGreaterThanOrEqual(LINES_IN_STEP);
    expect(Math.max(...work)).toBeLessThanOrEqual(LINES_IN_STEP + 100);
  });

  it('change nothing', () => {
    const text = new DocumentText(MAIN, `:a: 1\n\n${lines(9000)}\n{a}`, false);
    const { end, pieces, linesRead } = inOneGo(readPiecesInSteps(text, optionsFor({}), null));
    expect([end.attributes.get('a'), linesRead]).toEqual(['1', text.lines.length]);
    expect(pieces.length).toBeGreaterThan(100);
  });
});

describe('what is kept', () => {
  it.each([1, 2, 3, 4])('gives the same as a new reading, for invented books that are changed (%i)', (seed) => {
    let [checks, linesKept, linesFresh] = [0, 0, 0];
    for (let index = 0; index < 12; index++) {
      const comparison = compareKeptWithFresh(seed, index);
      expect(comparison.difference).toBeNull();
      checks += comparison.checks;
      linesKept += comparison.linesKept;
      linesFresh += comparison.linesFresh;
    }
    expect(checks).toBeGreaterThan(200);
    expect(linesKept).toBeLessThan(linesFresh);
  });

  it('holds no text of before, however often somebody types', () => {
    const chapter = lines(600, 'a sentence somebody has written');
    const typed = (count: number): string => `:a: 1\n\n${chapter}\n== Title ${count}\n\nText ${count} {a}\n\n${chapter}`;
    const readings = heldInMemory(() => {
      let last = new DocumentReadings(typed(0), optionsFor({}));
      last.own(MAIN);
      for (let count = 1; count <= 2000; count++) {
        last = new DocumentReadings(typed(count), optionsFor({}), last);
        last.own(MAIN);
      }
      return last;
    }, ({ linesRead }) => linesRead);
    const fresh = heldInMemory(() => {
      const one = new DocumentReadings(typed(2000), optionsFor({}));
      one.own(MAIN);
      return one;
    }, ({ linesRead }) => linesRead);
    expect(readings.seen).toBeLessThan(200);
    expect(fresh.seen).toBeGreaterThan(1200);
    expect(readings.bytes).toBeLessThan(5 * fresh.bytes);
  });

  it('holds one text of an included file, however often somebody types in it', () => {
    const chapter = lines(8000, 'a sentence somebody has written').split('\n');
    // Each time further up. The text keeps its length, so that all the rest is taken over.
    const typed = (count: number): Files => ({ 'a.adoc': chapter.map((line, index) => (index % 40 === 0 && index >= (150 - count) * 40 ? line.toUpperCase() : line)).join('\n') });
    const after = (count: number): { readonly seen: number; readonly bytes: number } => heldInMemory(() => {
      let last = new DocumentReadings('include::a.adoc[]', optionsFor(typed(0)));
      for (let version = 0; version <= count; version++) {
        last = new DocumentReadings('include::a.adoc[]', optionsFor(typed(version)), last);
        last.own(MAIN);
      }
      return last;
    }, ({ linesRead }) => linesRead);
    const [once, often] = [after(1), after(150)];
    expect(often.seen).toBeLessThan(200);
    expect(often.bytes).toBeLessThan(3 * once.bytes);
  });

  it.each([
    ['attributes, each used by a title', (index: number): string => `:a${index}: x\n== T{a${index}} *b*\n`], ['attributes that a text sets', (index: number): string => `{set:a${index}:x}\n\n`],
    ['counters', (index: number): string => `{counter:a${index}}\n\n`], ['conditions of one line each', (index: number): string => `ifdef::x${index}[== T]\n`],
  ])('grows with the document and not with its square: many %s', (_, lineOf) => {
    const held = (count: number): number => heldInMemory(() => {
      const readings = new DocumentReadings(`= T\n\n${Array.from({ length: count }, (__, index) => lineOf(index)).join('')}`, optionsFor({}));
      readings.own(MAIN);
      return readings;
    }, ({ linesRead }) => linesRead).bytes;
    expect(held(4000)).toBeLessThan(5 * held(1000));
  });

  it('holds nothing of a reading that has reached a limit, as no other can go on from it', () => {
    const text = `= Book\n\n${'include::a.adoc[]\n\n'.repeat(10_050)}`;
    const files = optionsFor({ 'a.adoc': '== One\n\nword\n' });
    const fresh = heldInMemory(() => readStructure(text, files), ({ events }) => events.length);
    const next = heldInMemory(() => {
      const before = new DocumentReadings(text, files);
      before.read(NOTHING, true);
      return new DocumentReadings(`${text}x\n`, files, before);
    }, ({ linesRead }) => linesRead);
    expect(fresh.seen).toBeGreaterThan(10_000);
    expect(next.bytes).toBeLessThan(fresh.bytes / 2);
  });

  it('ends where the part of a document that includes itself starts in what is included', () => {
    const text = `${'A line.\n'.repeat(70)}include::${MAIN}[]\n`;
    const files = optionsFor({}, { resolveInclude: (target): IncludeAnswer => ({ file: target, content: '----\nword\n----\n' }) });
    expect(new DocumentReadings(text, files).read(NOTHING, true)).toEqual({ ...readStructure(text, files), answers: NOTHING });
  });

  it('remembers no file that has ended without a block', () => {
    const text = `= Book\n\n${'include::a.adoc[]\n\nA line.\n\n'.repeat(1000)}`;
    const { pieces } = inOneGo(readPiecesInSteps(new DocumentText(MAIN, text, false), optionsFor({ 'a.adoc': 'ifdef::x[]\n== T\nendif::[]\n' }), null));
    expect(pieces.length).toBeGreaterThan(20);
    expect(Math.max(...pieces.map(({ start }) => start?.recorded.waiting.length ?? 0))).toBeLessThan(3);
  });
});
