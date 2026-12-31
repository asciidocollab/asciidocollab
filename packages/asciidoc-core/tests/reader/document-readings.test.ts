import { DocumentReadings, unclosedBlocks, type ReadOptions } from '../../src/reader';
import { readEveryRegion } from '../../src/reader/read-structure';
import type { IncludeAnswer } from '../../src/reader/preprocessor';
import { inOneGo } from '../../src/reader/steps';
import { MAIN } from './reading';

const optionsFor = (files: Readonly<Record<string, string>>, others: Partial<ReadOptions> = {}): ReadOptions => ({
  file: MAIN, resolveInclude: (target): IncludeAnswer => (files[target] === undefined ? 'missing' : { file: target, content: files[target] }), ...others,
});

const answering = (title: string): ReadOptions => ({
  file: MAIN, resolveInclude: (target, _, open): IncludeAnswer => ({ file: target, content: target === 'a.adoc' ? 'include::c.adoc[]' : (open.has('a.adoc') ? `== ${title}` : '== Same') }),
});

const looksFor = (text: string, wanted: string, files: Readonly<Record<string, string>> = {}): boolean => new DocumentReadings(text, optionsFor(files)).looksFor((name) => name === wanted);

describe('the readings of one text', () => {
  const text = '= T\n\ninclude::a.adoc[]\n\ninclude::b.adoc[]\n\nifdef::x[]\n----\nendif::[]\n\nifdef::y[]\n....\nendif::[]';
  const files = { 'a.adoc': '== A' };

  it('are made once for all who ask', () => {
    const readings = new DocumentReadings(text, optionsFor(files));
    expect(readEveryRegion(text, readings.options)).toEqual(readEveryRegion(text, optionsFor(files)));
    const { linesRead } = readings;
    expect(unclosedBlocks(text, readings.options)).toEqual(unclosedBlocks(text, optionsFor(files)));
    expect(unclosedBlocks(text, readings.options)).toHaveLength(2);
    readEveryRegion(text, readings.options);
    expect(readings.linesRead).toBeLessThan(linesRead + 200);
  });

  it('are the same whether conditions alone find what is told or all else, as long as nothing is', () => {
    const readings = new DocumentReadings(text, optionsFor(files));
    expect(readings.read(new Map(), true)).toBe(readings.read(new Map(), false));
    expect(readings.read(new Map([['x', true]]), true)).not.toBe(readings.read(new Map([['x', true]]), false));
  });

  it('are not those of a part of it, of another file and of a chapter', () => {
    const readings = new DocumentReadings(text, optionsFor(files));
    expect([readings.isOf(text, { file: MAIN }), readings.isOf('x', { file: MAIN }), readings.isOf(text, { file: 'a.adoc' }), readings.isOf(text, { file: MAIN, start: 'chapter' })]).toEqual([true, false, false, false]);
    expect(new DocumentReadings(text, { file: MAIN, start: 'chapter' }).isOf(text, { file: MAIN, start: 'chapter' })).toBe(true);
  });

  it('know the text of every file that was read', () => {
    const readings = new DocumentReadings(text, optionsFor(files));
    readings.read(new Map(), true);
    expect([...readings.texts]).toEqual([[MAIN, text], ['a.adoc', '== A']]);
  });

  it('know the files of the pieces they have taken over', () => {
    const before = new DocumentReadings(text, optionsFor(files));
    before.read(new Map(), true);
    const readings = new DocumentReadings(`${text}\nmore`, optionsFor(files), before);
    readings.read(new Map(), true);
    expect(readings.texts.get('a.adoc')).toBe('== A');
  });

  it('find a block that an included file leaves open, by its text', () => {
    const main = 'include::a.adoc[]\n\ntext\n\n----\ncode\n----';
    const open = { 'a.adoc': 'a\n\n----\nb' };
    expect(unclosedBlocks(main, new DocumentReadings(main, optionsFor(open)).options)).toEqual(unclosedBlocks(main, optionsFor(open)));
  });

  it('go on as long as every file that was looked for is the same', () => {
    const readings = new DocumentReadings(text, optionsFor(files));
    expect(readings.goOnWith(text, optionsFor(files))).toBe(true);
    readings.read(new Map(), true);
    expect(readings.goOnWith(text, optionsFor({ ...files }))).toBe(true);
    expect(readings.goOnWith(text, optionsFor({ ...files, 'c.adoc': 'not asked for' }))).toBe(true);
    expect(readings.goOnWith(`${text}x`, optionsFor(files))).toBe(false);
    expect(readings.goOnWith(text, optionsFor({ 'a.adoc': '== B' }))).toBe(false);
    expect(readings.goOnWith(text, optionsFor({ ...files, 'b.adoc': '' }))).toBe(false);
    expect(readings.goOnWith(text, optionsFor(files, { attributes: new Map([['x', '']]) }))).toBe(false);
    expect(readings.goOnWith(text, { file: MAIN })).toBe(false);
  });

  it('know which attributes the document looks for', () => {
    expect(looksFor('ifdef::a[]\nx\nendif::[]', 'a')).toBe(true);
    expect(looksFor('x {a}', 'a')).toBe(true);
    expect(looksFor('include::{a}.adoc[]', 'a')).toBe(true);
    expect(looksFor('include::f.adoc[]', 'a', { 'f.adoc': 'x\n\n{a}' })).toBe(true);
    expect(looksFor(':a: b\n\nx {b}', 'a')).toBe(false);
  });

  it('list the titles and anchors of each file', () => {
    const readings = new DocumentReadings('[[m]]\n== M\n\ninclude::f.adoc[]', optionsFor({ 'f.adoc': '== F\n\n[[g]]\nx' }));
    const { symbols, symbolsByFile } = inOneGo(readings.idsOfInSteps(readings.read(new Map(), true)));
    expect(new Set([...symbolsByFile.values()].flat())).toEqual(new Set(symbols));
    expect([...symbolsByFile].map(([file, inFile]) => [file, inFile.map(({ kind, name }) => `${kind} ${name}`)])).toEqual([['main.adoc', ['section m', 'anchor m']], ['f.adoc', ['section _f', 'anchor g']]]);
  });

  it('do not go on where a file is answered otherwise while others are open', () => {
    const text = 'include::a.adoc[]\n\ninclude::c.adoc[]';
    const readings = new DocumentReadings(text, answering('One'));
    readings.read(new Map(), true);
    expect(readings.goOnWith(text, answering('One'))).toBe(true);
    expect(readings.goOnWith(text, answering('Two'))).toBe(false);
  });

  it('look for the files in the new place once they go on', () => {
    const readings = new DocumentReadings('ifdef::x[]\ninclude::a.adoc[]\nendif::[]', optionsFor({}));
    readings.read(new Map(), true);
    expect(readings.goOnWith('ifdef::x[]\ninclude::a.adoc[]\nendif::[]', optionsFor(files))).toBe(true);
    expect(readings.read(new Map([['x', true]]), true).lines.has('a.adoc')).toBe(true);
  });

  it('are made in about one go where the document includes itself', () => {
    const text = `${'word\n\n'.repeat(20)}include::${MAIN}[]\n\n${'word\n\n'.repeat(20)}include::${MAIN}[]\n`;
    const readings = new DocumentReadings(text, optionsFor({ [MAIN]: text }));
    const { lineCount } = readings.read(new Map(), true);
    expect(lineCount).toBeGreaterThan(100_000);
    expect(readings.linesRead).toBeLessThan(1.1 * lineCount);
  });

  it('are made from the pieces of those before, also where nobody has asked for any in between', () => {
    const long = 'word\n\n'.repeat(1000);
    const first = new DocumentReadings(long, optionsFor({}));
    first.read(new Map(), true);
    const third = new DocumentReadings(`${long}x`, optionsFor({}), new DocumentReadings(`${long}y`, optionsFor({}), first));
    third.read(new Map(), true);
    expect(third.linesRead).toBeLessThan(200);
  });
});

const WORDS = 'word\n\n'.repeat(100);

/** What a text says to somebody who has kept what an older one had. That has to be the same as without. */
function expectAsFresh(before: string, now: string, optionsBefore: ReadOptions, options = optionsBefore): void {
  const older = new DocumentReadings(before, optionsBefore);
  older.read(new Map(), true);
  older.own(MAIN);
  const [kept, fresh] = [new DocumentReadings(now, options, older), new DocumentReadings(now, options)].map((readings) => [
    readings.read(new Map(), true), readings.own(MAIN).readings.map(({ reading, lines, headings }) => [{ ...reading }, lines, headings]),
  ]);
  expect(kept).toEqual(fresh);
}

describe('the last line of a document', () => {
  it.each([['', 1], [WORDS, 1], ['ifdef::x[]\nendif::[]\n', 1], [WORDS, 2]])('is known where a file brings it (%#)', (above, count) => {
    const readings = new DocumentReadings(`${above}${'include::a.adoc[]\n'.repeat(count)}ifdef::x[]\nword\nendif::[]`, optionsFor({ 'a.adoc': 'a' }));
    expect(readings.read(new Map(), false).lines.get('a.adoc')).toEqual(['text']);
  });
});

describe('the pieces of an older text', () => {
  it('are read again for another setting where the line above them is another one', () => {
    // Behind so much that is left out a piece starts before the next line was looked at.
    const text = `word\n\nifdef::x[]\n== T\nendif::[]\nifdef::y[]\n${WORDS}endif::[]\ninclude::u.adoc[]\n\n${WORDS}`;
    const options = optionsFor({}, { resolveInclude: () => 'unavailable' });
    const [kept, fresh] = [[new Map(), new Map([['x', true]])], [new Map([['x', true]])]].map((settings) => {
      const readings = new DocumentReadings(text, options);
      return settings.map((answers) => readings.read(answers, true)).at(-1);
    });
    expect(kept?.events.find(({ type }) => type === 'include')).toMatchObject({ above: { line: 4 } });
    expect(kept?.events).toEqual(fresh?.events);
  });

  it('are read again where a text above them is not known any more, or is now', () => {
    const options = optionsFor({}, { resolveInclude: () => 'unavailable' });
    const [known, unknown] = ['word', 'include::u.adoc[]'].map((first) => `${first}\n\n${WORDS}[#last]`);
    expectAsFresh(known, unknown, options);
    expectAsFresh(unknown, known, options);
  });

  it.each([[1, 2], [2, 1]])('are read again for another setting where the document has other lines beside them (%i, %i)', (before, now) => {
    const [older, newer] = [before, now].map((value) => `ifndef::x[]\n:w: ${value}\nendif::[]\n\n${WORDS}ifeval::["{w}" != "2"]\n[[b]]<<gone>>\nendif::[]\n\nifdef::x[]\nIN\nendif::[]`);
    expectAsFresh(older, newer, optionsFor({}));
  });

  it('count for the limits of a document as much as new ones', () => {
    const text = `ifdef::x[]\n:f: a\nendif::[]\n\n${'include::{f}.adoc[]\n\n'.repeat(9990)}`;
    const textWith = (more: string): string => `${text}${more}\n\ninclude::b.adoc[]\n\nifdef::x[]\nIN\nendif::[]`;
    expectAsFresh(textWith(''), textWith('include::{f}.adoc[]\n\n'.repeat(20)), optionsFor({ 'a.adoc': 'x', 'b.adoc': '== B' }));
  });

  it('are not taken from a setting with which the document has reached a limit', () => {
    const [large, small] = [9900, 1].map((lines) => optionsFor({ 'a.adoc': `// tag::t[]\nword\n// end::t[]\n${'other words, other words, other words, and more\n'.repeat(lines)}`, 'b.adoc': '== B' }));
    // The last of these is the first one that is too much.
    const text = `ifdef::x[]\n:f: a\nendif::[]\n\n${'include::{f}.adoc[tag=t]\n\n'.repeat(565)}${WORDS}include::b.adoc[]\n\nifdef::x[]\nIN\nendif::[]`;
    expectAsFresh(text, text, large, small);
  });
});
