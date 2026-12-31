import { KeptSections, type FileSection, type ReadOptions } from '../../src/reader';
import type { IncludeAnswer } from '../../src/reader/preprocessor';
import { heldInMemory } from './heap';
import { MAIN } from './reading';

const optionsFor = (files: Readonly<Record<string, string>> = {}): ReadOptions => ({
  file: MAIN, resolveInclude: (target): IncludeAnswer => (files[target] === undefined ? 'missing' : { file: target, content: files[target] }),
});

/** The sections, each as `line level title`, with a mark for those the document leaves out. */
const written = (sections: readonly FileSection[]): string[] => sections.map(({ line, level, title, isShown }) => `${line} ${level} ${title}${isShown ? '' : ' (left out)'}`);

const sectionsOf = (text: string, files?: Readonly<Record<string, string>>): string[] => written(new KeptSections().read(text, optionsFor(files)));

describe('the size of what is kept', () => {
  it('counts the values that are set and those that are taken away', () => {
    const entries = Array.from({ length: 200 }, (_, index) => `:a${index}: value\n`).join('');
    const sizeWith = (below: string): number => {
      const kept = new KeptSections();
      const words = 'word\n\n'.repeat(200);
      kept.read(`${entries}\n${words}${below}\n\n${words}`, optionsFor());
      return kept.size;
    };
    const plain = sizeWith('word');
    expect(sizeWith(':a1!:')).toBeGreaterThan(plain);
    expect(sizeWith(':a1!:')).toBeLessThan(plain + 5000);
    expect(sizeWith(`:b: ${'x'.repeat(10_000)}`)).toBeGreaterThan(plain + 10_000);
  });
});

describe('the sections of a document', () => {
  it('are its titles, but not those of other files, of cells and of no section', () => {
    expect(sectionsOf('= T\n\n== One\n\ninclude::a.adoc[]\n\n[discrete]\n== Not\n\n|===\na|== Cell\n|===\n\n=== Two', { 'a.adoc': '== A' })).toEqual(['1 0 T', '3 1 One', '14 2 Two']);
  });

  it('are as deep as a level offset makes them, and none is above the title of the document', () => {
    expect(sectionsOf('====== Five\n\n:leveloffset: 1\n\n====== Six\n\n:leveloffset: 3\n\n===== Seven\n\n====== Eight\n\n:leveloffset: -9\n\n== Zero'))
      .toEqual(['1 5 Five', '5 6 Six', '9 7 Seven', '11 8 Eight', '15 0 Zero']);
  });

  it('have the level the included files give them', () => {
    expect(sectionsOf('include::a.adoc[]\n\n== One', { 'a.adoc': ':leveloffset: +1' })).toEqual(['3 2 One']);
  });

  it('are there as well where a condition leaves them out, as each condition has them', () => {
    expect(sectionsOf('== One\n\nifdef::x[]\n:leveloffset: 1\n\n== With x\nendif::[]\n\nifdef::y[]\n== With y\nendif::[]')).toEqual(['1 1 One', '6 2 With x (left out)', '10 1 With y (left out)']);
  });

  it('are none where the document shows the line as text, whatever a condition would make of it', () => {
    expect(sectionsOf('ifndef::x[]\n----\nendif::[]\n\n== Below')).toEqual([]);
  });

  it('are those of a man page whose first section is read twice', () => {
    const files = { 'e.adoc': '== NAME\n\ncmd does' };
    expect(sectionsOf('= cmd(1)\n:doctype: manpage\n\ninclude::e.adoc[]\n\nifdef::x[]\n\n== Left\n\nendif::[]\n\n== Below', files)).toEqual(['1 0 cmd(1)', '8 1 Left (left out)', '12 1 Below']);
    // The condition right below the file is met or not before the section is read again, and its paragraph then goes on to the title.
    expect(sectionsOf('= cmd(1)\n:doctype: manpage\n\ninclude::e.adoc[]\nifdef::x[]\n\n== Left\n\nendif::[]\n\n== Below', files)).toEqual(['1 0 cmd(1)']);
  });

  it('are found once where the document includes itself', () => {
    const text = `== One\n\ninclude::${MAIN}[]`;
    const options = { file: MAIN, resolveInclude: (target: string, _: string, open: ReadonlySet<string>): IncludeAnswer => (open.size > 2 ? 'missing' : { file: target, content: text }) };
    expect(written(new KeptSections().read(text, options))).toEqual(['1 1 One']);
  });
});

/** The id and the shown title of each. */
const namesIn = (text: string, files?: Readonly<Record<string, string>>): string[][] => new KeptSections().read(text, optionsFor(files)).map(({ id, shownTitle }) => [id, shownTitle]);

describe('the names of the sections', () => {
  it('are the ids of the page and the titles as they are shown', () => {
    expect(namesIn(':v: 2\n\n== Part {v}\n\n[#own]\n== B\n\n:sectids!:\n\n== C')).toEqual([['_part_2', 'Part 2'], ['own', 'B'], ['', 'C']]);
  });

  it('are for the title of the document that of the anchor right above it', () => {
    expect(namesIn('[#_a]\n= T\n\n== A')).toEqual([['_a', 'T'], ['_a_2', 'A']]);
    expect(namesIn('[#a]\n[[b]]\n= T')).toEqual([['b', 'T']]);
    expect(['[#]\n= T', '= T'].map((text) => namesIn(text))).toEqual([[['', 'T']], [['', 'T']]]);
  });

  it('count the titles, anchors and cells above them, also those of other files', () => {
    expect(namesIn('include::a.adoc[]\n\n== A\n\nx [[_b]]y\n\n== B\n\n|===\na|== A\n|===\n\n== A', { 'a.adoc': '== A' })).toEqual([['_a_2', 'A'], ['_b_2', 'B'], ['_a_4', 'A']]);
  });
});

describe('the sections that are kept', () => {
  const long = Array.from({ length: 300 }, (_, index) => `== Title ${index}\n\ntext\n\nifdef::x${index % 3}[]\n=== In ${index}\nendif::[]\n\n`).join('');

  it('are found again without reading, and after a change by reading what is around it', () => {
    const kept = new KeptSections();
    const first = kept.read(long, optionsFor());
    expect(first).toHaveLength(600);
    expect(kept.linesRead).toBeGreaterThan(2400);
    expect(kept.read(long, optionsFor())).toEqual(first);
    expect(kept.linesRead).toBe(0);
    const changed = long.replace('Title 150', 'Other');
    expect(kept.read(changed, optionsFor())).toEqual(new KeptSections().read(changed, optionsFor()));
    expect(kept.linesRead).toBeLessThan(500);
  });

  it.each([1, 40, 61, 62, 63, 64, 65, 100, 200])('have what is put in right behind a region of %i lines that is left out', (count) => {
    const above = `= T\n\n== A\n\nifdef::pdf[]\n${'word\n'.repeat(count)}endif::[]\n`;
    const kept = new KeptSections();
    for (const below of ['== B', '== New\n\n== B', '== New\n\n== B\n\nword', '']) {
      expect(kept.read(above + below, optionsFor())).toEqual(new KeptSections().read(above + below, optionsFor()));
    }
    expect(written(kept.read(`${above}== Last`, optionsFor()))).toEqual(['1 0 T', '3 1 A', `${count + 7} 1 Last`]);
  });

  it('forget settings nobody needs any more', () => {
    const kept = new KeptSections();
    kept.read(long, optionsFor());
    const { size } = kept;
    kept.read(long.replaceAll(/^(?:ifdef|endif).*$/gm, ''), optionsFor());
    expect(kept.size).toBeLessThan(size / 2);
  });

  it('hold nothing of a reading that has reached a limit, as no other can go on from it', () => {
    const kept = new KeptSections();
    const many = `${'include::a.adoc[]\n\n'.repeat(10_050)}== Last\n`;
    expect(kept.read(many, optionsFor({ 'a.adoc': 'word\n' }))).toHaveLength(1);
    expect(kept.size).toBeLessThan(1000);
  });

  it('are found in steps', () => {
    const steps = new KeptSections().readInSteps(long.repeat(10), optionsFor());
    let count = 0;
    let step = steps.next();
    for (; step.done !== true; step = steps.next()) count++;
    expect(count).toBeGreaterThan(4);
    expect(step.value).toHaveLength(6000);
  });

  it('hold no text of before, however often it is changed, and say how much they hold', () => {
    const paragraphs = Array.from({ length: 12_000 }, (_, index) => `== Title ${index}\n\nA sentence somebody has written, with some words in it.\n\n`);
    const kept = heldInMemory(() => {
      const sections = new KeptSections();
      sections.read(paragraphs.join(''), optionsFor());
      for (let edit = 1; edit <= 700; edit++) {
        paragraphs[(edit * 7919) % paragraphs.length] = `== Edited ${edit}\n\nAnother sentence.\n\n`;
        sections.read(paragraphs.join(''), optionsFor());
      }
      return sections;
    }, ({ linesRead, size }) => ({ linesRead, size }));
    const fresh = heldInMemory(() => {
      const sections = new KeptSections();
      sections.read(paragraphs.join(''), optionsFor());
      return sections;
    }, ({ linesRead, size }) => ({ linesRead, size }));
    expect(kept.seen.linesRead).toBeLessThan(200);
    expect(kept.bytes).toBeLessThan(3 * fresh.bytes);
    expect(kept.seen.size).toBeGreaterThan(kept.bytes / 2);
    expect(kept.seen.size).toBeLessThan(kept.bytes * 4);
  }, 180_000);

  it('count the lines of included files that are held for a place in them', () => {
    const files = { 'a.adoc': 'word\n\n'.repeat(500) };
    const [alone, included] = ['word\n\n'.repeat(500), 'include::a.adoc[]'].map((text) => {
      const kept = new KeptSections();
      kept.read(text, optionsFor(files));
      return kept.size;
    });
    expect(included).toBeGreaterThan(alone / 2);
  });
});
