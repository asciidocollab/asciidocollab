import { PlacesLeft, placesOfAttributes, placesOfId, placesOfTargets, placesOfTitles, type PlacesIn } from '../../src/reader';

/** What stands at each place, up to the end of the word. */
const wordsAt = (placesIn: PlacesIn, content: string): string[] => placesIn(content).map((from) => /^[^\s\]}:,+>[]*/.exec(content.slice(from))?.[0] ?? '');

describe('the places where attributes are written', () => {
  const placesOfWeb = placesOfAttributes((name) => name === 'web');

  it.each([
    ['a reference', 'x {web} y', ['web']],
    ['one in capital letters', 'x {Web}', ['Web']],
    ['one whose name goes on', 'x {website} {my-web}', []],
    ['an entry', ':web: 1\n:other: {web}\n', ['web', 'web']],
    ['an entry that takes the value away', ':!web:\n:web!:\n', ['web', 'web!']],
    ['a set entry within a line, and counters', '{set:web:1} {set:web!} {counter:web} {counter2:web:3}', ['web', 'web!', 'web', 'web']],
    ['conditions behind the mark at the top of a file, and in a cell', '\uFEFFifdef::web[]\n|===\na|ifdef::web[x]\n|===\n', ['web', 'web']],
    ['conditions', 'ifdef::a,web+b[]\nifndef::web[x]\nendif::web[]\n\\ifdef::web[]\n', ['web', 'web', 'web', 'web']],
    ['a comparison', 'ifeval::["{web}" == "1"]\n', ['web']],
    ['an entry in the cell of a table', '|===\na|:web: 1\n|===\n', ['web']],
    ['plain text', 'the web: a net\nhttps://web:80/\n', []],
  ])('are those of %s', (_what, content, words) => {
    expect(wordsAt(placesOfWeb, content).toSorted()).toEqual([...words].toSorted());
  });

  it('are found by the name under which an attribute is kept', () => {
    expect(wordsAt(placesOfAttributes((name) => name === 'table-caption'), ':table-caption: x\n')).toEqual(['table-caption']);
    expect(placesOfAttributes((name) => name === 'sectnums')(':numbered:\n')).toEqual([1]);
  });
});

describe('the titles that can have an id', () => {
  it.each([
    ['one with its words', '== My Part\n', ['My']],
    ['one with a prefix and a number', '=== My: Part\n\n# My part\n', ['My', 'My']],
    ['one that is underlined', 'My Part\n-------\n', ['My']],
    ['none with another word', '== My other part\n\nOther\n-----\n', []],
    ['one that is underlined below the mark at the top of a file', '\uFEFFMy part\n-------\n', ['']],
    ['one whose underline stands below comments and conditions', 'ifdef::x[]\nMy part\nendif::[]\n// c\n-------\n', ['My']],
    ['one that an included file can underline, or the file around it', 'My part\ninclude::a.adoc[]\n\nMy {x}', ['My', 'My']],
    ['none in a line of text in front of an include, or in the end of a block', 'My <<a>> text\ninclude::a.adoc[]\n\n----\nx\n----', []],
    ['one in front of a cell that says how it is written', '|== My z|x\n', ['My']],
    ['one in front of such a cell with another word', '|== My other a|x\n', []],
    ['none in plain text', 'My Part\n\nText\n', []],
    ['one with an attribute, which can be anything', '== {x} part\n\n== {x} other\n', ['{x']],
    ['one with markup, a macro or an index term', '== My https://a.b\n\n== <<a>>\n\n== ((A)) b\n\n== A (C)\n\n== [[x]]Y\n', ['My', '<<a', '((A))', 'A', '']],
    ['one in the cell of a table', '|===\na|== My part|x\n|===\n', ['My']],
    ['one whose brace is closed behind the end of a cell', '== My {a:b}\n', ['My']],
    ['none behind a letter', 'x == My part\n', []],
    ['none in a comparison', 'ifeval::["{a}" == "my"]\nx\nendif::[]\n', []],
    ['none for the start of the words, and one for their end, as others can stand in front', '== My\n\n== Part\n', ['Part']],
    ['none in a list of attributes above a block', '[{x}]\n====\nx\n====\n', []],
    ['one where a line is underlined that is as long, give or take a character', 'My part\n-------\n\nMy part\n------\n\nMy part\n--------\n', ['My', 'My', 'My']],
    ['none where the line below is longer or shorter', 'My part\n----\nx\n----\n\nMy part\n---------\n', []],
    ['one at the end of a table cell that is underlined', 'a|My part\n-------\n', ['a|My']],
    ['one in a table that says what its cells end with', '[separator=x]\n|===\na-== My part\n|===\n', ['My']],
    ['none behind another character without such a table', 'a-== My part\n', []],
  ])('are %s', (_what, content, words) => {
    expect(wordsAt(placesOfTitles('_my_part'), content)).toEqual(words);
  });

  it.each([['_my_part_2', 1], ['_my_part_two', 0], ['my-part', 1], ['_my_other_part', 1], ['_part_my', 0]])('can have the id %s: %i', (id, count) => {
    expect(placesOfTitles(id)('== My part\n')).toHaveLength(count);
  });

  it('go on behind a separator that ends no line', () => {
    expect(placesOfTitles('_my_part')('My\u{2028} part\n--------\n')).toEqual([0]);
  });
});

describe('the places where ids are written', () => {
  it.each([
    ['anchors', '[[a]]\n[[a,Text]]\n[#a]\n[id=a]\n[id="a"]\nanchor:a[]\n', 6],
    ['cross references', '<<a>> <<a,Text>> xref:a[] <<b.adoc#a>> <<#a>>\n', 5],
    ['no other names', '[[ab]] <<a-b>> <<b_a>> a [a]\n', 0],
    ['an id that an attribute makes', '[[{x}]]\n[#{x}{y}]\nanchor:{x}[]\n[id="{x}"]\n', 4],
    ['no other attribute', '[[b]] {x}\n', 0],
    ['no id with a word that this one has not, or behind a list', '[[{x}-b]]\n[#p{x}]\nimage:a.png[]#{x}\n', 0],
    // Only a line feed ends a line, but there are more characters that count as blanks.
    ['an id behind another blank', '<<\u{2028}a>> <<\u{A0}a>>\n', 2],
  ])('are those of %s', (_what, content, count) => {
    expect(placesOfId('a')(content)).toHaveLength(count);
  });

  it('takes no letter of an id for a pattern', () => {
    expect(placesOfId('a.b')('<<axb>> <<a.b>>')).toEqual([10]);
  });
});

describe('the places where files are named', () => {
  const placesOfFile = placesOfTargets((target) => target.endsWith('a.png'), ['image::', 'image:', '<<']);

  it.each([
    ['image::a.png[]\n\nimage:x/a.png[] image::b.png[]', ['a.png', 'x/a.png']],
    // A macro can start within what looks like the target of another one.
    ['image: image:a.png[] <<a.png>> <<a.png,Text>>', ['a.png', 'a.png', 'a.png']],
    ['a.png', []],
  ])('in %j are at %j', (content, words) => {
    expect(wordsAt(placesOfFile, content)).toEqual(words);
  });
});

describe('the places without an answer', () => {
  it('are struck out by the answers that were noted, once somebody asks for that', () => {
    const left = new PlacesLeft();
    left.add('a', [9, 2, 5]);
    left.add('b', []);
    expect([left.has('a'), left.has('b')]).toEqual([true, false]);
    // One in the other, and out of order.
    left.note('a', { from: 4, to: 6 });
    left.note('a', { from: 1, to: 8 });
    left.note('b', { from: 0, to: 9 });
    expect(left.has('a')).toBe(true);
    left.strikeOut();
    expect(left.has('a')).toBe(true);
    // The end of a place is no part of it.
    left.note('a', { from: 8, to: 9 });
    left.strikeOut();
    expect(left.areIn((file) => file === 'a')).toBe(true);
    left.note('a', { from: 9, to: 10 });
    left.strikeOut();
    expect(left.areIn(() => true)).toBe(false);
  });
});
