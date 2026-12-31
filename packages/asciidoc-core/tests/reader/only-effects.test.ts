import { isDeepStrictEqual } from 'node:util';
import { DocumentReadings, FileLines, readStructure, type DocumentStructure, type ReadOptions } from '../../src/reader';
import type { IncludeAnswer } from '../../src/reader/preprocessor';
import { withoutPlainText } from '../../src/reader/included-lines';
import { linesOf } from '../../src/reader/source-line';
import { BOOK, diceFor, randomBook, type Files } from './random-books';

const shortened = (text: string): string => withoutPlainText(linesOf(text, 'a.adoc')).map((line) => line.text).join('\n');

/** What a document says about its own file, and what holds at its end. */
const ownPart = ({ events, lines, blocks, markup, attributes, shownAttributes }: DocumentStructure): unknown => ({
  events: events.filter(({ place }) => place.file === BOOK), lines: lines.get(BOOK), blocks: blocks.filter(({ opening }) => opening.file === BOOK),
  markup: markup.flatMap((text) => text.lines.filter(({ place }) => place.file === BOOK)), uses: markup.flatMap(({ uses = [] }) => uses.filter(({ place }) => place.file === BOOK)),
  attributes, shownAttributes,
});

/** Puts more text into the files of a book, so that there is something to leave out. */
function withText(files: Files, dice: (limit: number) => number): Files {
  const more = (text: string): string => text.split('\n').flatMap((line) => {
    if (dice(2) === 0) return [line];
    const words = Array.from({ length: 1 + dice(6) }, (_, index) => `Plain text ${index}`);
    return [line, ...(dice(2) === 0 ? words : words.flatMap((word) => [word, ''])), ...(dice(2) === 0 ? [''] : [])];
  }).join('\n');
  return Object.fromEntries(Object.entries(files).map(([name, text]) => [name, name === BOOK ? text : more(text)]));
}

describe('included files that are read only for their effect', () => {
  it('keeps a little of the text of a paragraph, with its last line', () => {
    expect(shortened('One\ntwo\nthree\nfour\nfive\nsix\n----\n')).toBe('One\ntwo\nthree\nsix\n----\n');
  });

  it('keeps two of the paragraphs in a row', () => {
    expect(shortened('One\n\nTwo\n\nThree\nand more\n\nFour\n\n== Title\n\nFive\n')).toBe('One\n\nTwo\n\n== Title\n\nFive\n');
  });

  it.each([',===', ':===', '[format=csv]', '[separator=;]', '[{options}]'])('leaves out nothing below "%s", where each line can be a row', (line) => {
    const rows = 'One\n\n'.repeat(5);
    expect(shortened(`${rows}${line}\n${rows}`)).toBe(`One\n\nOne\n\n${line}\n${rows}`);
    const read = (top: string): number => {
      const readings = new DocumentReadings(`${top}\ninclude::a.adoc[]\n`, { file: BOOK, resolveInclude: () => ({ file: 'a.adoc', content: rows }), onlyEffects: new FileLines() });
      readings.read(new Map(), true);
      return readings.linesRead;
    };
    expect(read(line) - read('text')).toBe(6);
  });

  it('leaves out nothing below an include, which can start such a table', () => {
    const rows = 'One\n\n'.repeat(5);
    expect(shortened(`include::b.adoc[]\n${rows}`)).toBe(`include::b.adoc[]\n${rows}`);
  });

  it.each(['{x}', 'a:: b', ':x: y', '* item', '. item', '1. item', 'a) item', '|cell', '"q"', 'a \\', '[[x]]', 'x [[y]]', 'image::x.png[]', '// tag::x[]', '....', ' indented', '`code`', '$$x$$', 'a,b', '+'])('leaves "%s" where it is', (line) => {
    const lines = Array.from({ length: 6 }, () => line).join('\n');
    expect(shortened(lines)).toBe(lines);
  });

  it('counts only the lines it takes, and keeps the numbers of all', () => {
    const text = `${'Some text.\n\n'.repeat(1000)}:x: y\n`;
    const resolveInclude = (): IncludeAnswer => ({ file: 'a.adoc', content: text });
    const readings = new DocumentReadings('include::a.adoc[]\n\n{x}\n', { file: BOOK, resolveInclude, onlyEffects: new FileLines() });
    const read = readings.read(new Map(), true);
    expect(read.attributes.get('x')).toBe('y');
    expect(read.events.find((event) => event.type === 'entry')?.place).toMatchObject({ file: 'a.adoc', line: 2001 });
    expect(readings.linesRead).toBeLessThan(50);
  });

  it('keeps the whole purpose of a man page', () => {
    const text = 'cmd - does\na\nlot\nof\nwork\nfor you\n';
    const read = readStructure('= cmd(1)\n:doctype: manpage\n\n== NAME\n\ninclude::a.adoc[]\n', { file: BOOK, resolveInclude: () => ({ file: 'a.adoc', content: text }), onlyEffects: new FileLines() });
    expect(read.attributes.get('manpurpose')).toBe('does a lot of work for you');
  });

  it('selects lines by their number in the whole file', () => {
    const text = 'One\ntwo\nthree\nfour\nfive\nsix\n:x: y\n:z: w\n';
    const read = readStructure('include::a.adoc[lines=7]\n\ntext\n', { file: BOOK, resolveInclude: () => ({ file: 'a.adoc', content: text }), onlyEffects: new FileLines() });
    expect([read.attributes.get('x'), read.attributes.has('z')]).toEqual(['y', false]);
  });

  it('says the same about the document as when they are read whole', () => {
    for (let index = 0; index < 1500; index++) {
      const dice = diceFor(5, index);
      const book = randomBook(dice);
      const files = withText(book.files, dice);
      const { resolveInclude, ...others } = book.optionsFor(files);
      // Of a document that includes itself, those lines are left out as well.
      const options: ReadOptions = { ...others, resolveInclude: (target, from, open) => (target === BOOK ? 'missing' : resolveInclude?.(target, from, open) ?? 'missing') };
      const whole = ownPart(readStructure(files[BOOK], options));
      const short = ownPart(readStructure(files[BOOK], { ...options, onlyEffects: new FileLines() }));
      if (!isDeepStrictEqual(short, whole)) expect({ index, files, short }).toEqual({ index, files, short: whole });
    }
  });
});
