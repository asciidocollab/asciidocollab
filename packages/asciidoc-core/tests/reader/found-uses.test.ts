import { DocumentReadings, onlyUses, type FoundUse, type KindOfUse } from '../../src/reader';
import { UseCollector } from '../../src/reader/use-collector';
import type { UsesOfLines } from '../../src/reader/uses-of-lines';
import { inOneGo } from '../../src/reader/steps';
import { MAIN, optionsFor, type Surroundings } from './reading';

const inEverySetting = (text: string, surroundings?: Surroundings): ReadonlyMap<string, readonly FoundUse[]> => inOneGo(new DocumentReadings(text, optionsFor(surroundings)).usesInEverySettingInSteps());

const usesOf = (text: string, surroundings?: Surroundings): readonly FoundUse[] => inEverySetting(text, surroundings).get(MAIN) ?? [];

/** Each use as `kind name: all of it`. */
function writtenIn(text: string, surroundings?: Surroundings): string[] {
  return usesOf(text, surroundings).map(({ kind, name, whole, place }) => {
    expect(text.slice(place.from, place.to).toLowerCase()).toBe(name.toLowerCase());
    return `${kind} ${name}: ${text.slice(whole.from, whole.to)}`;
  });
}

/** The same where the page has a link in the place of an include. */
const linksIn = (text: string): string[] => {
  const uses = inOneGo(new DocumentReadings(text, { file: MAIN, resolveInclude: () => 'text' }).usesInEverySettingInSteps()).get(MAIN) ?? [];
  return uses.map(({ kind, whole }) => `${kind} ${text.slice(whole.from, whole.to)}`);
};

/** What an included file has for a reference that has no value the first time. */
const valueInFile = (below: string): unknown => inEverySetting(`include::a.adoc[]\n\n:x: A\n\n${below}`, { files: { 'a.adoc': 'a {x}' } }).get('a.adoc')?.map(({ value, isShown }) => [value, isShown]);

/** Where the images of a document are looked for, on the page and in the PDF. */
const foldersOf = (text: string, surroundings?: Surroundings): unknown[] =>
  usesOf(text, surroundings).flatMap(({ kind, folders }) => (kind === 'image' ? [folders && [[...folders.html], [...folders.pdf]]] : []));

describe('what a document defines and uses', () => {
  it('is found with its place', () => {
    const text = '= T\n:x: a \\\n  {y}\n:!z:\n\n{x} {set:v:1} {counter:n}\n\nimage::a.png[]\n\nb image:c.png[{x}]\n\nifdef::x,y[]\nendif::[]';
    expect(writtenIn(text)).toEqual([
      'definition x: :x: a \\\n  {y}', 'reference y: {y}', 'definition z: :!z:', 'reference x: {x}', 'definition v: {set:v:1}', 'definition n: {counter:n}',
      'image a.png: image::a.png[]', 'image c.png: image:c.png[{x}]', 'reference x: {x}', 'condition x: ifdef::x,y[]', 'condition y: ifdef::x,y[]',
    ]);
  });

  it.each<[string, string, string[]]>([
    ['below the first blank line', '= T\n:a: 1\n// b\n:b: 2\n\n:c: 3', ['c']],
    ['below a text without a title', ':a: 1\n\n:b: 2\n\nText\n\n:c: 3', ['c']],
    ['in the text itself, which has no entry', '= T\n\n{set:a:1}', []],
    ['and in no cell, which has a header of its own', '= T\n\n|===\na|\n:a: 1\n\n:b: 2\n|===', []],
    ['also where a condition leaves it out', '= T\nifdef::x[]\n:a: 1\nendif::[]\n\nifdef::x[]\n:b: 2\nendif::[]', ['b']],
  ])('tells the entries below the header: %s', (_, text, names) => {
    expect(usesOf(text).filter(({ isInBody }) => isInBody).map(({ name }) => name)).toEqual(names);
  });

  it('tells the entries below the header in the files of the document', () => {
    const files = { 'set.adoc': ':a: 1\n\n:b: 2', 'ch.adoc': '= C\n:c: 3' };
    const found = inEverySetting('= T\ninclude::set.adoc[]\n\ninclude::ch.adoc[leveloffset=+1]', { files });
    expect(Object.keys(files).map((file) => found.get(file)?.map(({ name, isInBody }) => [name, isInBody]))).toEqual([[['a', undefined], ['b', true]], [['c', true]]]);
  });

  it('is found in the files alone that somebody asks for', () => {
    const readings = new DocumentReadings('{x}\n\ninclude::a.adoc[]\n\ninclude::b.adoc[]', optionsFor({ files: { 'a.adoc': '{y}\n\nifdef::z[{y}]', 'b.adoc': '{y}' } }));
    expect([...inOneGo(readings.usesInEverySettingInSteps((file) => file === 'a.adoc'))].map(([file, uses]) => [file, uses.map(({ name }) => name)])).toEqual([['a.adoc', ['y', 'z', 'y']]]);
  });

  it('has the value that stands there', () => {
    const values = usesOf(':x: a\n:!y:\n\n{x} {y} {set:v:1}{set:x!}').map(({ kind, name, value }) => [kind, name, value]);
    expect(values).toEqual([['definition', 'x', 'a'], ['definition', 'y', null], ['reference', 'x', 'a'], ['reference', 'y', null], ['definition', 'v', '1'], ['definition', 'x', null]]);
  });

  it('goes on in another file, and in the line that stands for an include', () => {
    const found = inEverySetting('include::a.adoc[]\n  {x} b', { files: { 'a.adoc': ':x: image:a.png[] \\\n' } });
    expect(found.get('a.adoc')?.map(({ kind, name, whole }) => [kind, name, whole])).toEqual([['definition', 'x', { from: 0, to: 19 }], ['image', 'a.png', { from: 4, to: 17 }]]);
    expect(found.get(MAIN)?.map(({ kind, name }) => `${kind} ${name}`)).toEqual(['include a.adoc', 'reference x']);
    const missing = ':x: image:a.png[] \\\ninclude::gone.adoc[]\n\n{x}';
    expect(writtenIn(missing, { files: {} })).toEqual([`definition x: ${missing.split('\n')[0]}`, 'image a.png: image:a.png[]', 'include gone.adoc: include::gone.adoc[]', 'reference x: {x}']);
  });

  it('ends with its file where it goes on in the next copy of that', () => {
    const files = { 'a.adoc': '[a]\n:x: image:a.png[] \\\n' };
    const found = inEverySetting('include::a.adoc[]\ninclude::a.adoc[]', { files }).get('a.adoc') ?? [];
    expect(found.map(({ kind, whole }) => [kind, whole])).toEqual([['definition', { from: 4, to: 23 }], ['image', { from: 8, to: 21 }]]);
  });

  it('stands in a link too that the page has in the place of an include', () => {
    const include = 'include::{y}.adoc[a {y},image:c.png[]]';
    expect(linksIn(`b\n${include}`)).toEqual([`include ${include}`, 'reference {y}', 'reference {y}', 'image image:c.png[]']);
    expect(linksIn(`:x: {y} \\\n${include}`)).toEqual(['definition :x: {y} \\\n' + include, 'reference {y}', `include ${include}`, 'reference {y}', 'reference {y}', 'image image:c.png[]']);
    expect(linksIn('|===\n|b\ninclude::a.adoc[a {y}]\n|===')).toEqual(['include include::a.adoc[a {y}]', 'reference {y}']);
    // Without the backslash the line is in two pieces, of which the last one is known.
    expect(linksIn(String.raw`|===
|b
include::a.adoc[{x} \| {y}]
|===`)).toEqual([String.raw`include include::a.adoc[{x} \| {y}]`, 'reference {y}']);
  });

  it('is that of a document nobody has told anything', () => {
    const uses = inOneGo(new DocumentReadings('{x}\n\n{set:x:1}\n\n* {x}', { file: MAIN }).usesInEverySettingInSteps()).get(MAIN);
    expect(uses?.map(({ value, isSetInPdf }) => [value, isSetInPdf])).toEqual([[null, undefined], ['1', undefined], [null, true]]);
  });

  it('has the value the page shows where the reader comes to it twice', () => {
    expect(usesOf('= {x} T\n:x: A').map(({ kind, value }) => [kind, value])).toEqual([['reference', 'A'], ['definition', 'A']]);
  });

  it('is found in every file, and once in one that is included twice', () => {
    const files = { 'a.adoc': 'a {x}\n\nimage::b.png[]\n' };
    const found = inEverySetting(':imagesdir: one\n\ninclude::a.adoc[]\n\n:imagesdir: two\n\ninclude::a.adoc[]', { files });
    expect(found.get(MAIN)?.map(({ kind, name }) => `${kind} ${name}`)).toEqual(['definition imagesdir', 'include a.adoc', 'definition imagesdir', 'include a.adoc']);
    expect(found.get('a.adoc')?.map(({ kind, name }) => `${kind} ${name}`)).toEqual(['reference x', 'image b.png']);
    expect([...(found.get('a.adoc')?.[1]?.folders?.html ?? [])]).toEqual(['one', 'two']);
  });

  it('has a value in a file that is included twice if one of the texts the page shows has', () => {
    expect(valueInFile('include::a.adoc[]')).toEqual([['A', true]]);
    expect(valueInFile('[partintro]\n--\ninclude::a.adoc[]\n--')).toEqual([[null, true]]);
  });

  it('says what the render drops, and what another render shows', () => {
    const statesOf = (text: string): unknown[] => usesOf(text).filter(({ kind }) => kind === 'reference').map(({ name, isShown, isInDocument }) => [name, isShown, isInDocument]);
    expect(statesOf('{x}\n\nifdef::p[]\n{y}\nendif::[]')).toEqual([['x', true, true], ['y', true, false]]);
    expect(statesOf(':attribute-missing: drop-line\n\na\n{nope} {x}\n\n{nope}')).toEqual([['nope', true, true], ['x', true, true], ['nope', true, true]]);
    expect(statesOf(':attribute-missing: drop-line\n\n|===\n|a |b\n\na|\n{nope}\n|===')).toEqual([['nope', false, true]]);
    expect(usesOf(':attribute-missing: drop-line\n\na\nb {nope} pass:a[{x}]').at(-1)).toMatchObject({ name: 'x', isShown: false, isInDocument: true });
  });

  it('is read by its text alone where no render shows it', () => {
    const lines = [':a: {b}', ':!c:', String.raw`{d} \{e} +{f}+ {set:g:1} {counter:h} {i`, 'image::j.png[]', 'k image:l.png[]', 'ifdef::m,,n[]', 'endif::[]', 'include::o.adoc[]'];
    const text = `ifdef::x[]\nifndef::x[]\n${lines.join('\n')}\nendif::[]\nendif::[]`;
    const unread = usesOf(text).filter(({ isShown }) => !isShown);
    expect(unread.map(({ kind, name }) => `${kind} ${name}`)).toEqual([
      'definition a', 'reference b', 'definition c', 'reference d', 'definition g', 'definition h', 'image j.png', 'image l.png', 'condition m', 'condition n', 'include o.adoc',
    ]);
    expect(unread.map(({ name, place }) => text.slice(place.from, place.to) === name)).not.toContain(false);
    expect(unread.map(({ name, value }) => [name, value]).slice(0, 4)).toEqual([['a', '{b}'], ['b', undefined], ['c', null], ['d', undefined]]);
  });
});

describe('an image that a file shows in very many places', () => {
  it('is put together once for each of them', () => {
    const count = 500;
    const place = { from: 0, to: 9 };
    const collector = new UseCollector();
    const add = jest.spyOn(Set.prototype, 'add');
    for (let folder = 0; folder < count; folder++) {
      const folders = { html: new Set([`html${folder}`]), pdf: new Set([`pdf${folder}`]) };
      collector.add({ kind: 'image', name: 'a.png', file: MAIN, line: 1, place, whole: place, isShown: true, isInDocument: true, folders, targets: new Set([`a${folder}.png`]) });
    }
    const times = add.mock.calls.length;
    add.mockRestore();
    const [image] = collector.byFile.get(MAIN) ?? [];
    expect([image.folders?.html.size, image.folders?.pdf.size, image.targets?.size]).toEqual([count, count, count]);
    // Three to make each of them, and three to put it to the others.
    expect(times).toBeLessThan(7 * count);
  });
});

/** What is on the page for the links to it, and where these lead. */
const idsIn = (readings: DocumentReadings) => inOneGo(readings.idsOfInSteps(readings.read(new Map(), true)));

/** Of each text that is left, whether it is shown, how many lines it has and how many uses. */
const markupKept = (text: string): unknown[] =>
  new DocumentReadings(text, { ...optionsFor(), keep: onlyUses }).read(new Map(), true).markup.map(({ isShown, lines, uses = [] }) => [isShown, lines.length, uses.length]);

describe('a document of which only the uses are kept', () => {
  const FILES = { 'a.adoc': 'plain\n\n{x} {y}\n\n{x}\n\nmore {z}\n' };
  const TEXT = [
    '= T {x}', ':x: 1', '', 'include::a.adoc[]', '', 'plain', '', '{x} image:a.png[]', '', 'image:b.png[]', '', '[[i]]b', '', 'see <<i>> and {x}', '', '////', '{x}', '////', '', 'ifdef::o[]', '{y}', '', 'image::{x}.png[]', 'endif::[]',
    '', '.{set:v:1}', '[subs=-attributes]', '{x}', '', '{gone} {set:x!}', '', '{x}', '', '|===', 'a|{x}', '', '{y}', '|===', '', '{v}',
  ].join('\n');

  it('has them all as before, and the same ids and links', () => {
    const [all, kept] = [undefined, onlyUses].map((keep) => new DocumentReadings(TEXT, { ...optionsFor({ files: FILES }), keep }));
    expect([...inOneGo(kept.usesInEverySettingInSteps())]).toEqual([...inOneGo(all.usesInEverySettingInSteps())]);
    expect(idsIn(kept)).toEqual(idsIn(all));
  });

  it('still knows which text the page shows nothing of and which it leaves out, as a value is missing', () => {
    const text = ':attribute-missing: drop-line\n\n|===\n|a |b\n\na|\n{nope}\n|===\n\n{nope} {x}';
    const shownWith = (keep?: typeof onlyUses): unknown[] =>
      [...inOneGo(new DocumentReadings(text, { ...optionsFor(), keep }).usesInEverySettingInSteps()).values()].flat().map(({ name, isShown }) => [name, isShown]);
    expect(shownWith(onlyUses)).toEqual([['attribute-missing', true], ['nope', false], ['nope', true], ['x', true]]);
    expect(shownWith(onlyUses)).toEqual(shownWith());
  });

  it('knows that of the copies of a cell as well, of which a counter makes each another one', () => {
    const readings = new DocumentReadings(':attribute-missing: drop-line\n\n[cols="2a"]\n|===\n|b 2*|{x} {counter:n}\n', optionsFor());
    expect(inOneGo(readings.usesOfLinesInSteps({ files: [MAIN], kinds: new Set(['reference']) })).get(MAIN)).toMatchObject([{ name: 'x', value: null, isShown: true }]);
  });

  it('keeps no line without one, and one text for all that have nothing else', () => {
    expect(markupKept('{x}\n\nplain\n\n{x} {x}\n\n<<a>> {x}\n\n{x}\n\n[subs=-attributes]\nplain')).toEqual([[true, 0, 3], [true, 1, 1], [true, 0, 1]]);
    expect(markupKept('{x}\n\n{set:y!}\n\n{x}')).toHaveLength(3);
  });

  it('is read anew where another one was kept whole', () => {
    const whole = new DocumentReadings('a\n', optionsFor());
    const read = whole.read(new Map(), true);
    const kept = new DocumentReadings('a\n', { ...optionsFor(), keep: onlyUses }, whole);
    expect([read.markup.length, kept.read(new Map(), true).markup.length]).toEqual([1, 0]);
  });
});

describe('an image in a text', () => {
  it.each([
    ['image:a.png[b\nc] image:d e.png[]', ['image a.png: image:a.png[b', 'image d e.png: image:d e.png[]']],
    [String.raw`a image:b.png[\] c] d`, [String.raw`image b.png: image:b.png[\] c]`]],
    ['a image:b.png[', []],
    ['a image:b.png [] image::c.png[]', []],
    ['> image:a.png[]\n> -- b image:c.png[]', ['image a.png: image:a.png[]', 'image c.png: image:c.png[]']],
    ['* image:a.png[]\nimage:b.png[]', ['image a.png: image:a.png[]', 'image b.png: image:b.png[]']],
  ])('is found in %j', (text, images) => {
    expect(writtenIn(text)).toEqual(images);
  });

  it('keeps a reference in what it shows as it is written', () => {
    expect(writtenIn(':x: b\n\n[subs=+macros]\n----\nimage:{x}.png[]\n----')).toEqual(['definition x: :x: b', 'image {x}.png: image:{x}.png[]']);
  });
});

describe('the folders of an image', () => {
  it.each([
    ['image::a.png[]', [['', '']]],
    [':imagesdir: one\n\nimage::a.png[]\n\nb image:b.png[]\n\n:imagesdir!:\n\nimage::c.png[]', [['one', 'one'], ['one', 'one'], ['', '']]],
    ['image::a.png[imagesdir=one]', [['one', '']]],
    ['{set:imagesdir:one}\n\nimage::a.png[]\n\n* image:b.png[]\n\nc image:c.png[]', [['one', 'one'], ['', 'one'], ['one', 'one']]],
    [':attribute-missing: drop-line\n:imagesdir: one\n\na\n{nope} image:a.png[]', [['one', 'one']]],
    [':x: image:a.png[]\n:imagesdir: one\n\n{x}', [['one', 'one']]],
    ['image:a.png[]\nb image:b.png[] pass:a[{set:imagesdir:one}] pass:m[image:c.png[\\]]', [['', ''], ['', ''], ['one', 'one']]],
    ['{set:imagesdir:one} image:a.png[] pass:a[{set:imagesdir:two}]\n\nb image:b.png[]', [['one', 'one'], ['two', 'two']]],
    ['* image:a.png[] pass:a[{set:imagesdir:one}]\n\nb image:b.png[]', [['', ''], ['', '']]],
    [':imagesdir: one\n\n[subs="macros,attributes"]\n{set:imagesdir:two} image:a.png[]\n\nimage:b.png[]', [['one', 'one'], ['two', 'two']]],
    ['.T image:a.png[]\n|===\n|image:b.png[] a|image::c.png[]\n|===', [['', ''], ['', ''], ['', '']]],
  ])('are those of the page and of the PDF in %j', (text, folders) => {
    expect(foldersOf(text)).toEqual(folders.map((pair) => pair.map((folder) => [folder])));
  });

  it.each([
    ['image::a.png[]\n\n[id=]\n.T {set:imagesdir:one}\nimage::b.png[]\n\nc image:c.png[]', [['one', ''], ['one', ''], ['one', 'one']]],
    [':x: image:a.png[]\n\n* {x} image:b.png[]\n\n[id=]\n== T {set:imagesdir:one}\n\nimage::c.png[]\n\n:imagesdir: two\n\nimage::d.png[]', [['one', ''], ['', ''], ['one', 'one'], ['two', 'two']]],
    [':imagesdir: one\n\na image:a.png[]\n\n[id=]\n== T {set:imagesdir!}\n\nb image:b.png[]', [['', 'one'], ['', '']]],
    ['a image:a.png[]\n\n{set:imagesdir:one}\n\nimage::b.png[]\n\n[id=]\n== T {set:imagesdir:two}\n\nimage::c.png[]', [['two', ''], ['one', 'one'], ['one', 'one']]],
  ])('are in the PDF not those of a title that only the page has read before: %j', (text, folders) => {
    expect(foldersOf(text)).toEqual(folders.map((pair) => pair.map((folder) => [folder])));
  });

  it('are those of every render', () => {
    expect(foldersOf('ifdef::x[]\n:imagesdir: one\nendif::[]\n\nimage::a.png[]')).toEqual([[['', 'one'], ['', 'one']]]);
  });

  describe('where the format decides', () => {
    const page = { attributes: { backend: 'html5', 'backend-html5': '', 'basebackend-html': '' } };
    const print = 'ifdef::backend-pdf[]\n:imagesdir: print\nendif::[]\n';

    it.each([
      ['two formats set a folder', `${print}ifdef::backend-html5[]\n:imagesdir: web\nendif::[]\n\nimage::a.png[]`, [['web'], ['web', 'print']]],
      ['only the page has the image', `${print}\nifdef::backend-html5[]\nimage::a.png[]\nendif::[]`, [[''], ['']]],
      ['only the PDF has it', `${print}\nifndef::backend-html5[]\nimage::a.png[]\nendif::[]`, [[], ['print']]],
      ['both are based on HTML', `ifdef::basebackend-html[]\n:imagesdir: one\nendif::[]\n${print}\nimage::a.png[]`, [['one'], ['one', 'print']]],
      ['the value is compared', 'ifeval::["{backend}" == "pdf"]\n:imagesdir: print\nendif::[]\n\nifeval::["{backend}" == "html5"]\nimage::a.png[]\nendif::[]', [[''], ['']]],
      ['a format of neither has it', 'ifdef::backend-docbook5[]\n:imagesdir: one\nendif::[]\n\nimage::a.png[]', [[''], ['']]],
      ['another attribute decides as well', `ifdef::x[]\n:imagesdir: one\nendif::[]\n${print}\nimage::a.png[]`, [['', 'one'], ['', 'print', 'one']]],
    ])('are those of the two renders: %s', (_, text, folders) => {
      expect(foldersOf(text, page).map((found) => JSON.stringify(found))).toEqual([JSON.stringify(folders)]);
    });

    it('are all that some format has where nobody says which one the document is read for', () => {
      expect(foldersOf(`${print}\nimage::a.png[]`)).toEqual([[['', 'print'], ['', 'print']]]);
    });
  });

  it.each([
    ['of which only a part is taken, where too much is looked through for that', { 'a.adoc': `// tag::t[]\n// end::t[]\n${'x'.repeat(1_000_000)}`, 'b.adoc': '\nimage::b.png[]' }, 'include::a.adoc[tag=t]\n'.repeat(268), true],
    ['of which there are too many, as the render leaves them out as well', { 'a.adoc': 'x', 'b.adoc': '\nimage::b.png[]' }, 'include::a.adoc[]\n'.repeat(9999), undefined],
    ['that is too long, as the render leaves it out as well', { 'a.adoc': `:imagesdir: one\n// ${'x'.repeat(17_000_000)}`, 'b.adoc': '\nimage::b.png[]' }, '', undefined],
  ])('may be others below a file %s: %#', (_, files, includes, isUnsure) => {
    const text = `image::a.png[]\n\n${includes}include::b.adoc[]\n\n${'include::a.adoc[tag=t]\n'.repeat(3)}include::a.adoc[]\n\nimage::c.png[]`;
    const images = [...inEverySetting(text, { files }).values()].flat().filter(({ kind }) => kind === 'image');
    expect(images.map((image) => [image.name, image.isUnsure, [...(image.folders?.html ?? [])]])).toEqual([['a.png', undefined, ['']], ['c.png', isUnsure, ['']], ['b.png', undefined, ['']]]);
    expect(usesOf('include::gone.adoc[]\n\nimage::a.png[]')[1].isUnsure).toBeUndefined();
  });

  it('may be others where that is so with one setting of the conditions', () => {
    const files = { 'a.adoc': `// tag::t[]\n// end::t[]\n${'x'.repeat(1_000_000)}` };
    const text = `ifdef::x[]\n${'include::a.adoc[tag=t]\n'.repeat(269)}endif::[]\n\nimage::c.png[]`;
    expect(usesOf(text, { files }).at(-1)).toMatchObject({ kind: 'image', isUnsure: true, folders: { html: new Set(['']) } });
  });

  it('are none for what is no image', () => {
    expect(writtenIn(String.raw`\image:a.png[] image: b.png[] image:c.png +image:d.png[]+ pass:[image:e.png[]] pass:m[image:f.png[\]]`)).toEqual([String.raw`image f.png: image:f.png[\]]`]);
    expect(writtenIn('image:a+b+.png[] image: c\nimage:d[')).toEqual(['image a+b+.png: image:a+b+.png[]']);
    expect(writtenIn('[subs=attributes]\n----\nimage:a.png[]\n----')).toEqual([]);
  });
});

const linesOf = (text: string, wanted: UsesOfLines, surroundings?: Surroundings): Array<[string, readonly string[]]> =>
  [...inOneGo(new DocumentReadings(text, optionsFor(surroundings)).usesOfLinesInSteps(wanted))].map(([file, uses]) => [file, uses.map(({ kind, name, value, isInDocument }) => `${kind} ${name} ${value} ${isInDocument}`)]);

describe('what the lines of some files define and use', () => {
  const ALL: ReadonlySet<KindOfUse> = new Set(['definition', 'reference', 'condition', 'image', 'include']);

  it('has the kinds that are asked for', () => {
    const text = ':x: a\n\n{x} image:a.png[]\n\nimage::b.png[]\n\ninclude::a.adoc[]\n\n:y: image:c.png[]\n\nifdef::x[]\nb\nendif::[]\nifdef::z[{x}]';
    const kindsIn = (kinds: ReadonlySet<KindOfUse>): readonly string[] => linesOf(text, { files: [MAIN], kinds }, { files: { 'a.adoc': '{x}' } })[0][1];
    expect(kindsIn(ALL)).toHaveLength([...ALL].map((kind) => kindsIn(new Set([kind])).length).reduce((sum, count) => sum + count, 0));
    expect(kindsIn(new Set(['definition']))).toEqual(['definition x a true', 'definition y image:c.png[] true']);
    expect(kindsIn(new Set(['image']))).toEqual(['image a.png undefined true', 'image b.png undefined true', 'image c.png undefined true']);
    expect(kindsIn(new Set(['include']))).toEqual(['include a.adoc undefined true']);
    expect(kindsIn(new Set(['reference']))).toEqual(['reference x a true', 'reference x a false']);
  });

  it('is that of the files that are asked for, in the document and in what its conditions leave out', () => {
    const files = { 'a.adoc': '{x}', 'b.adoc': '{x}', 'c.adoc': '{x}' };
    const text = ':x: 1\n\ninclude::a.adoc[]\n\ninclude::b.adoc[]\n\nifdef::z[]\ninclude::c.adoc[]\nendif::[]';
    expect(linesOf(text, { files: ['b.adoc', 'c.adoc'], kinds: ALL }, { files })).toEqual([['b.adoc', ['reference x 1 true']], ['c.adoc', ['reference x 1 false']]]);
  });

  it('may be another picture below an include that is too much to look through, whichever files are asked for', () => {
    const files = { 'a.adoc': `// tag::t[]\n// end::t[]\n${'x'.repeat(1_000_000)}`, 'b.adoc': 'image::b.png[]' };
    const text = `${'include::a.adoc[tag=t]\n'.repeat(269)}\n${'x\n\n'.repeat(400)}include::b.adoc[]`;
    const isUnsure = (...asked: readonly string[]): unknown => inOneGo(new DocumentReadings(text, optionsFor({ files })).usesOfLinesInSteps({ files: asked, kinds: new Set(['image']) })).get('b.adoc')?.map((use) => use.isUnsure);
    expect(isUnsure('b.adoc', MAIN)).toEqual([true]);
    expect(isUnsure('b.adoc')).toEqual([true]);
  });

  it('counts by its text where no attributes show a line', () => {
    const text = 'ifdef::a[]\nifndef::a[]\n{x} image:a.png[]\nendif::[]\nendif::[]';
    expect(linesOf(text, { files: [MAIN], kinds: new Set(['reference', 'image']) })).toEqual([[MAIN, ['reference x undefined false', 'image a.png undefined false']]]);
    expect(linesOf(text, { files: [MAIN], kinds: new Set(['image']) })).toEqual([[MAIN, ['image a.png undefined false']]]);
  });

  it('ends where nothing more is needed', () => {
    const files = { 'a.adoc': '{x}', 'b.adoc': '{x}\n\n'.repeat(100) };
    const readings = new DocumentReadings('include::a.adoc[]\n\ninclude::b.adoc[]', optionsFor({ files }));
    const wanted = { files: ['a.adoc'], kinds: ALL };
    expect(inOneGo(readings.usesOfLinesInSteps(wanted, { file: 'a.adoc', times: 1 })).get('a.adoc')).toHaveLength(1);
    expect(readings.linesRead).toBeLessThan(100);
  });
});
