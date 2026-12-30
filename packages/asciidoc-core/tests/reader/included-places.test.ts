import { isFirstTime } from '../../src/reader';
import { eventsOf, read, titlesOf } from './reading';

describe('a file that is included more than once', () => {
  const files = { 'a.adoc': 'x\n\nifdef::u[]\n== One\nendif::[]\n\nifeval::["{part}" == "b"]\n== Second\nendif::[]' };
  const linesOf = (text: string): readonly string[] => read(text, { files }).lines.get('a.adoc') ?? [];

  it('has a line that is left out only where every place leaves it out', () => {
    expect(linesOf('include::a.adoc[]\n\n:u:\n\ninclude::a.adoc[]')[3]).toBe('title');
    expect(linesOf(':u:\n\ninclude::a.adoc[]\n\n:u!:\n\ninclude::a.adoc[]')[3]).toBe('title');
    expect(linesOf('include::a.adoc[]\n\ninclude::a.adoc[]')[3]).toBe('skipped');
  });

  it('says for each line which place reads it first', () => {
    const structure = read(':part: a\n\ninclude::a.adoc[]\n\n:part: b\n\ninclude::a.adoc[]\n\ninclude::a.adoc[]', { files });
    expect(structure.firstTimes.get('a.adoc')).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 0]);
    expect(structure.events.flatMap((event) => (event.type === 'heading' ? [isFirstTime(structure, event.place)] : []))).toEqual([true, false]);
  });

  it.each([['a listing', '----'], ['a passthrough', '++++']])('is not there yet where %s shows it as it is written', (_, fence) => {
    const shown = `${fence}\ninclude::a.adoc[]\n${fence}`;
    const text = '[[z]]\n== A\n\nword';
    const timesIn = (document: string): readonly number[] | undefined => read(document, { files: { 'a.adoc': text } }).firstTimes.get('a.adoc');
    expect(timesIn(`${shown}\n\n${shown}\n\ninclude::a.adoc[]\n\ninclude::a.adoc[]`)).toEqual([2, 2, 2, 2]);
    expect(timesIn(`include::a.adoc[]\n\n${shown}`)).toEqual([0, 0, 0, 0]);
    expect(timesIn(`${shown}\n\n${shown}`)).toEqual([0, 0, 0, 0]);
    expect(timesIn(`${shown}\n\ninclude::a.adoc[lines=1..2]`)).toEqual([1, 1, 1, 0]);
  });

  it.each([['an example', '====', '===='], ['a quote', '____', '____'], ['a plain cell', '|===\n|', '|===']])('has a title where a place shows one, also if %s above has it as text', (_, opening, closing) => {
    const document = `${opening}\ninclude::a.adoc[leveloffset=+1]\n${closing}\n\ninclude::a.adoc[]`;
    const structure = read(document, { files: { 'a.adoc': '[#z]\n== A\n\nUnderlined\n----------\n\nword' } });
    expect(structure.lines.get('a.adoc')?.map((kind) => kind === 'title' || kind === 'underline')).toEqual([false, true, false, true, true, false, false]);
    expect(structure.events.flatMap((event) => (event.type === 'heading' && isFirstTime(structure, event.place) ? [event.title] : []))).toEqual(['A', 'Underlined']);
  });

  it('has all its lines, be they among those an include takes or not', () => {
    const tagged = { 'a.adoc': '== A\n\n== B' };
    expect(read('include::a.adoc[lines=1]\n\ninclude::a.adoc[lines=3]', { files: tagged }).lines.get('a.adoc')).toEqual(['title', 'blank', 'title']);
    expect(read('include::a.adoc[lines=1]\n\ninclude::a.adoc[lines=1]', { files: tagged }).lines.get('a.adoc')).toEqual(['title', 'blank', 'unread']);
  });

  it('is its own first time where it is included once', () => {
    const structure = read('include::a.adoc[]\n\n== Main', { files });
    expect(structure.firstTimes.size).toBe(0);
    expect(eventsOf('heading', '== Main').every(({ place }) => isFirstTime(structure, place))).toBe(true);
  });
});

const offsetOf = (text: string, chapter = '== C'): number | undefined => read(text, { files: { 'c.adoc': chapter } }).levelOffsets.get('c.adoc');

describe('the level offset at the top of an included file', () => {
  it.each([
    [':leveloffset: 2\n\ninclude::c.adoc[leveloffset=1]', 1], [':lo: +1\n\ninclude::c.adoc[leveloffset={lo}]', 1], [':leveloffset: 1\n\ninclude::c.adoc[leveloffset=+1]', 2], [':leveloffset: 1\n\ninclude::c.adoc[leveloffset=-1]', 0], ['include::c.adoc[]', 0],
    ['text\ninclude::c.adoc[]', 0], [':leveloffset: 1\n\n----\ninclude::c.adoc[]\n----', undefined], ['----\ninclude::c.adoc[]\n----\n\n:leveloffset: 1\n\ninclude::c.adoc[]', 1], [':leveloffset: 1\n\ninclude::c.adoc[]\n\n----\ninclude::c.adoc[]\n----', 1], ['include::c.adoc[]\n\n:leveloffset: 1\n\ninclude::c.adoc[]', 0], ['nothing', undefined],
  ])('is noted for %j', (text, expected) => {
    expect(offsetOf(text)).toBe(expected);
  });

  it('counts what stands in the block around it', () => {
    expect(offsetOf('====\n:leveloffset: 1\n\ninclude::c.adoc[]\n====')).toBe(1);
    expect(offsetOf('|===\na|\n:leveloffset: 1\n\ninclude::c.adoc[]\n|===')).toBe(1);
  });

  it('is not that which the file sets itself', () => {
    expect(offsetOf('include::c.adoc[]', ':leveloffset: 1\n\n== C')).toBe(0);
    expect(titlesOf('include::c.adoc[]', { files: { 'c.adoc': ':leveloffset: 1\n\n== C' } })).toEqual(['section 2 C']);
  });

  it('is there for a file that does nothing but include others, and for those', () => {
    const { levelOffsets } = read('include::a.adoc[leveloffset=+1]', { files: { 'a.adoc': 'include::b.adoc[leveloffset=+1]', 'b.adoc': '== B' } });
    expect([...levelOffsets].toSorted()).toEqual([['a.adoc', 1], ['b.adoc', 2]]);
  });

  it('is there for a file without a block', () => {
    expect(offsetOf(':leveloffset: 1\n\ninclude::c.adoc[]\n\ntext', '// c')).toBe(1);
    expect(offsetOf(':leveloffset: 1\n\ninclude::c.adoc[]', '')).toBe(1);
  });
});
