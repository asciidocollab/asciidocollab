import { readStructure, type AttributeUse } from '../../src/reader';
import { MAIN, read, type Surroundings } from './reading';
import { VALUE_CASES } from './value-cases';

/** Every use the reading notes, from top to bottom. */
function usesOf(text: string, surroundings?: Surroundings): AttributeUse[] {
  const { events, markup } = read(text, surroundings);
  return [...events.flatMap((event) => (event.type === 'use' ? event.uses : [])), ...markup.flatMap(({ uses = [] }) => uses)].toSorted((one, other) => one.place.from - other.place.from);
}

/** What stands for each reference, of which one that is replaced twice has the value it gets first. */
function valuesOf(text: string): unknown[] {
  const values = new Map<number, unknown>();
  for (const { kind, place, value } of usesOf(text)) if (kind === 'reference' && typeof values.get(place.from) !== 'string') values.set(place.from, value);
  return [...values.values()];
}

/** What each use covers in the text. */
const writtenIn = (text: string, surroundings?: Surroundings): string[] =>
  usesOf(text, surroundings).map(({ kind, name, place, namePlace }) => {
    expect(text.slice(namePlace.from, namePlace.to)).toBe(name);
    return `${kind} ${text.slice(place.from, place.to)}`;
  });

describe('the value of each reference', () => {
  it.each(VALUE_CASES)('is what the render shows: %s', (_, text, values) => {
    expect(valuesOf(text)).toEqual(values);
  });

  it('says where only the PDF has one, which replaces all text from top to bottom', () => {
    const [set, inItem, itself, inTitle] = usesOf('{set:x:A}\n\n* {x} {set:y:B}{y}\n\n.{x}\nimage::a.png[]');
    expect([set, inItem, itself, inTitle].map(({ name, isSetInPdf }) => [name, isSetInPdf])).toEqual([['x', undefined], ['x', true], ['y', undefined], ['y', undefined]]);
    expect(usesOf('{set:x:A}\n\n.{x}\nimage::a.png[]')[1]).toMatchObject({ value: null, isSetInPdf: true });
    expect(usesOf(':x: A\n\n{x}\n\n[id=]\n== S {set:x!}\n\n{x}').flatMap(({ kind, value, isSetInPdf }) => (kind === 'reference' ? [[value, isSetInPdf]] : []))).toEqual([[null, true], [null, undefined]]);
  });

  it('is there where the page shows nothing of it: in a value whose steps leave it alone', () => {
    for (const shown of ['{k1}', '[title="{k1}"]\nx', '[.r {k1}]#x#']) expect(usesOf(`:k2: b\n:k1: pass:q[_v_ {k2}]\n\n${shown}`)[0]).toMatchObject({ name: 'k2', value: 'b' });
  });
});

describe('a use of an attribute', () => {
  it.each([
    ['a {x} b {set:y:1} {set:z!} {set:!z} {counter:n} {counter2:m:3}', ['reference {x}', 'set {set:y:1}', 'set {set:z!}', 'set {set:!z}', 'counter {counter:n}', 'counter {counter2:m:3}']],
    [String.raw`\{x} {x\} \{set:x:1} \{counter:n}`, []],
    ['+{x}+ `+{x}+` pass:[{x}] pass:a[{x}]', ['reference {x}']],
    ['[subs=quotes]\n----\n{x}\n----', []],
    ['----\n{x}\n----\n\n// {x}\n\n////\n{x}\n////', []],
    ['ifdef::x[]\na\nendif::x[]\n\nifndef::x,y[b]', ['condition ifdef::x[]', 'condition endif::x[]', 'condition ifndef::x,y[b]', 'condition ifndef::x,y[b]']],
    ['ifeval::["{x}" == "{y}"]\na\nendif::[]', ['reference {x}', 'reference {y}']],
    ['[comment]\na\nifeval::["{x}" == ""]\nb\nendif::[]', []],
    ['= c(1)\n:doctype: manpage\n\n[comment]\na\nifeval::["{x}" == ""]\nb\nendif::[]', ['reference {x}']],
    ['* +a {x}\nb+ {y}', ['reference {y}']],
    [':x: {y}\n:!z:\n\nimage::{x}.png[{y}]\n\n[quote,{x}]\na', ['reference {y}', 'reference {x}', 'reference {y}', 'reference {x}']],
    [':x: {y} \\\n  {z}\n\na', ['reference {y}', 'reference {z}']],
    [':x{y}: a\n:k 1: {y}\n\na', ['reference {y}']],
    ['[[{x}]]\na\n\n[[a,{y}]]\nb', ['reference {x}', 'reference {y}']],
    ['* {x}\n+\n{y}\n\na:: {z}', ['reference {x}', 'reference {y}', 'reference {z}']],
    ['|===\n|{x} a|* {y}\n|===', ['reference {x}', 'reference {y}']],
  ])('is found with its place in %j', (text, uses) => {
    expect(writtenIn(text)).toEqual(uses);
  });

  it('stands in the file it is written in', () => {
    const files = { 'a.adoc': 'a {x}\n' };
    expect(usesOf('b\n\ninclude::a.adoc[]\n\ninclude::a.adoc[]', { files }).map(({ place }) => place)).toEqual([
      { file: 'a.adoc', line: 1, from: 2, to: 5 }, { file: 'a.adoc', line: 1, from: 2, to: 5, repeat: 1 },
    ]);
  });

  it('is in the target of an include that goes too deep, where the text shows it as it is written', () => {
    const [target] = usesOf(':x: A\n\n----\ninclude::a.adoc[depth=0]\n----', { files: { 'a.adoc': 'include::{x}.adoc[]' } });
    expect(target).toMatchObject({ kind: 'reference', name: 'x', value: 'A', place: { file: 'a.adoc', from: 9, to: 12 } });
  });

  it('knows its place where a table takes a backslash away', () => {
    expect(writtenIn('|===\n|a \\| {x}\n|===')).toEqual(['reference {x}']);
  });

  it('counts in a passthrough on a dropped line, and is left out', () => {
    const set = usesOf(':attribute-missing: drop-line\n\na\nb {nope} pass:a[{set:x:1}]').find(({ kind }) => kind === 'set');
    expect(set).toMatchObject({ name: 'x', isLeftOut: true });
  });

  it('stands in the list of an include that is not read', () => {
    for (const files of [{}, undefined]) expect(writtenIn('include::gone.adoc[tag={x}]', { files })).toEqual(['reference {x}']);
  });

  it('stands in an attribute line below a term, which an include that is not known may go on with', () => {
    const text = 'a::\n[b{x}]\n\ninclude::gone.adoc[]\n\nc';
    const { doubtfulLines } = readStructure(text, { file: MAIN, resolveInclude: () => 'unavailable' });
    expect([...doubtfulLines.get(MAIN) ?? []]).toContain(2);
    expect(writtenIn(text, { files: {} })).toEqual(['reference {x}']);
  });

  it('has its place in a file whose lines end with a single return here and there', () => {
    const content = 'p\rq\nr {x}\rs {y}\n';
    const uses = usesOf('include::a.adoc[lines=2..]', { files: { 'a.adoc': content } });
    expect(uses.map(({ place }) => [place.line, content.slice(place.from, place.to)])).toEqual([[3, '{x}'], [4, '{y}']]);
  });

  it('is not one in what an attribute stands for', () => {
    expect(usesOf(':x: \\{y}\n\n{x}').map(({ name, place }) => [name, place.file])).toEqual([['x', MAIN]]);
  });
});
