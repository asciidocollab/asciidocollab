/**
 * What the attribute lines above a block make of it, as the rendering of these documents by Asciidoctor shows.
 */
import { extractOwnAttributes, extractReferences, extractSymbols, realSectionTitles, verbatimRanges } from '../../src';
import { StyleAbove } from '../../src/extraction/style-above';

const isBook = (): boolean => false;
const titlesOf = (text: string): string[] => [...realSectionTitles(text).values()].map((title) => `${title.level} ${title.text}`);
const referencesOf = (text: string): string[] => extractReferences('f', text).filter(({ kind }) => kind === 'xref').map(({ target }) => target);
const anchorsOf = (text: string): string[] => extractSymbols('f', text).filter(({ kind }) => kind === 'anchor').map(({ name }) => name);

describe('the level of a title below attribute lines', () => {
  test.each([
    // A special section has at least level 1.
    ['[appendix]\n= Extra', ['1 Extra']],
    ['= Doc\n\n[appendix]\n= Extra', ['0 Doc', '1 Extra']],
    ['[appendix]\n=== Extra', ['2 Extra']],
    ['[foo]\n= Extra', ['1 Extra']],
    // The abstract is a chapter of a book.
    ['= Doc\n:doctype: book\n\n[abstract]\n=== Short', ['0 Doc', '1 Short']],
    ['= Doc\n\n[abstract]\n=== Short', ['0 Doc', '2 Short']],
    [':doctype: book\n\n= Doc\n\n[abstract]\n=== Short', ['0 Doc', '1 Short']],
    ['= Doc\nAna\nv1\n:doctype: book\n[abstract]\n=== Short', ['0 Doc', '1 Short']],
    // Only the header says what kind of document this is, and the last entry counts.
    ['= Doc\n:doctype: book\n:doctype: article\n\n[abstract]\n=== Short', ['0 Doc', '2 Short']],
    // Attributes and titles of a block above the document title leave its header open, a blank line there too.
    ['[source]\n:doctype: book\n[abstract]\n=== Short', ['1 Short']],
    ['.About\n[[top]]\n[source]\n\n[quote]\n:doctype: book\n\n[abstract]\n=== Short', ['1 Short']],
    ['\uFEFF// note\n:doctype: book\n[abstract]\n=== Short', ['1 Short']],
    ['\uFEFF:doctype: book\n[abstract]\n=== Short', ['1 Short']],
    // Right under the title they stand for the author and the revision.
    ['= Doc\n[subs=-quotes]\n:doctype: book\n\n[abstract]\n=== Short', ['0 Doc', '1 Short']],
    ['= Doc\nAna\nv1\n[quote]\n:doctype: book\n\n[abstract]\n=== Short', ['0 Doc', '2 Short']],
    ['[source]\ntext\n\n:doctype: book\n\n[abstract]\n=== Short', ['2 Short']],
    ['= Doc\n\n----\n:doctype: book\n----\n\n[abstract]\n=== Short', ['0 Doc', '2 Short']],
    ['= Doc\n\n:doctype: book\n\n[abstract]\n=== Short', ['0 Doc', '2 Short']],
    // These leave the level to the marker.
    ['= Doc\n\n[sect2]\n= Part', ['0 Doc', '0 Part']],
    ['= Doc\n\n[discrete]\n= Part', ['0 Doc', '0 Part']],
    ['= Doc\n\n[id="top"]\n= Part', ['0 Doc', '0 Part']],
    ['= Doc\n\n[role=x]\n= Part', ['0 Doc', '0 Part']],
    ['= Doc\n\n[.red]\n= Part', ['0 Doc', '0 Part']],
    ['= Doc\n\n[[top]]\n= Part', ['0 Doc', '0 Part']],
    ['[separator=!]\n= Doc', ['0 Doc']],
    // An empty style is one, but not above the title of the document.
    ['[""]\n= Doc', ['0 Doc']],
    ['= Doc\n\n[""]\n= Part', ['0 Doc', '1 Part']],
    // A later line without a style leaves the one above, and one with a style or an empty first place replaces it.
    ['= Doc\n\n[appendix]\n[.red]\n= Part', ['0 Doc', '1 Part']],
    ['= Doc\n\n[appendix]\n[%step]\n// note\n= Part', ['0 Doc', '1 Part']],
    ['= Doc\n\n[appendix]\n[sect1]\n= Part', ['0 Doc', '0 Part']],
    ['= Doc\n\n[appendix]\n[,x]\n= Part', ['0 Doc', '0 Part']],
    ['= Doc\n\n[appendix#a.b]\n= Part', ['0 Doc', '1 Part']],
    // It is over with the block it belongs to.
    ['= Doc\n\n[appendix]\n----\n----\n\n= Part', ['0 Doc', '0 Part']],
    ['= Doc\n\n[appendix]\n////\n////\n= Part', ['0 Doc', '1 Part']],
  ])('of %j is %j', (text, titles) => {
    expect(titlesOf(text)).toEqual(titles);
  });

  test.each([
    ['[[top]]\n= Doc\n\n<<top>>', ['top']],
    ['= Doc [[top]]\n\n<<top>>', ['top']],
  ])('leaves the id of the document title in %j', (text, anchors) => {
    expect(anchorsOf(text)).toEqual(anchors);
  });
});

describe('a paragraph that shows its lines as they are', () => {
  test.each([
    ['[source]\n$ q\n[appendix]\n== Not', []],
    ['[listing]\n$ q\n[[a]]\n== Not', []],
    ['[verse]\n[discrete]\na\n== Not', []],
    ['[verse]\na\n[discrete]\n== Not', []],
    // A blank line or a list continuation ends it.
    ['[source]\n$ q\n\n== Yes', ['1 Yes']],
    ['[source]\n$ q\n+\n[appendix]\n== Yes', ['1 Yes']],
    // Other styles have ordinary text below, which attribute lines end.
    ['[quote]\nq\n[appendix]\n== Yes', ['1 Yes']],
    ['q\n[appendix]\n== Yes', ['1 Yes']],
    // What is no paragraph.
    ['[source]\n:a: b\n[appendix]\n== Yes', ['1 Yes']],
    ['[source]\n.Title\n[appendix]\n== Yes', ['1 Yes']],
  ])('holds in %j the titles %j', (text, titles) => {
    expect(titlesOf(text)).toEqual(titles);
  });

  test('is one below the style that ended a description list, also when it looks like a term of it', () => {
    expect(titlesOf('y::\n[source]\nusage::\n[dedication]\n== Not')).toEqual([]);
  });

  test('is none below such a style when the line is a term of a list in the list', () => {
    expect(titlesOf('y::::\n[source]\nusage::\n[dedication]\n== Yes')).toEqual(['1 Yes']);
    expect(titlesOf('y::\n[source]\nusage;;\n[dedication]\n== Yes')).toEqual(['1 Yes']);
  });
});

describe('references below attribute lines', () => {
  test.each([
    ['[foo]\n  a <<x>>', []],
    ['[foo]\na <<x>>', ['x']],
    ['[lead]\n  a <<x>>\nb <<y>>\n\nc <<z>>', ['z']],
    ['[quote]\n  a <<x>>', ['x']],
    ['[normal]\n  a <<x>>', ['x']],
    ['[subs=]\na <<x>>', []],
    ['[subs=""]\na <<x>>', []],
    ['[subs=quotes]\na <<x>>', []],
    ['[subs=quotes]\na <<x>>\n[.red]\nb <<y>>', ['y']],
    ['[subs=macros]\na <<x>>', ['x']],
    ['[subs=+macros]\n[foo]\n  a <<x>>', ['x']],
    ['[subs=-quotes]\na <<x>>', ['x']],
    ['[subs=-quotes]\n[foo]\n  a <<x>>', []],
    // Only the render knows what an attribute stands for.
    ['[subs="{steps}"]\nSee <<x>>', ['x']],
    ['[subs="quotes,{steps}"]\nSee <<x>>', ['x']],
    ['[{style}]\n  See <<x>>', ['x']],
    // A break is no item, below which the style would be text.
    ['- - -\n[foo]\n  a <<x>>', []],
    // In a list item an attribute line is text, unless a continuation leads to it.
    ['* a\n[foo]\n  b <<x>>', ['x']],
    ['* a\n+\n[foo]\n  b <<x>>', []],
    ['* a\n+\n[foo]\nb <<x>>', ['x']],
    ['[foo]\n* a <<x>>', ['x']],
    // Neither a cell nor a title takes the style.
    ['|===\n|a\n[foo]\n  b <<x>>\n|===', ['x']],
    ['[foo]\n== a <<x>>', ['x']],
    ['[foo]\n  a <<x>>\n---------', ['x']],
    // The value of an entry goes on over a line that only looks like attributes.
    [':a: b \\\n[subs=]\nc <<x>>', ['x']],
  ])('in %j are %j', (text, references) => {
    expect(referencesOf(text)).toEqual(references);
  });
});

describe('a paragraph whose steps read no markup', () => {
  test('is text all the same, and no code sample', () => {
    expect(verbatimRanges('[subs=quotes]\nSome text.\n\n[foo]\n  more')).toEqual([]);
  });

  test('defines nothing', () => {
    expect(anchorsOf('[subs=quotes]\na [[x]]\n\nb [[y]]')).toEqual(['y']);
  });

  test('has an include in it read, with the attributes it names', () => {
    const found = extractReferences('f', '[subs=quotes]\na {b}\ninclude::{c}/d.adoc[]');
    expect(found.map(({ kind, target }) => [kind, target])).toEqual([['include', '{c}/d.adoc'], ['attributeRef', 'c']]);
  });
});

describe('inline assignments', () => {
  test.each([
    ['[subs=quotes]\n{set:a:1}\n\n{set:b:1}', ['b']],
    ['{set:a:1}', ['a']],
    ['pass:[{set:a:1}] {set:b:1}', ['b']],
    ['pass:a[{set:a:1}] {set:b:1}', ['a', 'b']],
    [String.raw`pass:[x\] {set:a:1}] {set:b:1}`, ['b']],
    ['{set:a:1} pass:[x] pass:[y {set:b:1}] {set:c:1}', ['a', 'c']],
    // A macro that is not closed is text.
    ['pass:[{set:a:1}', ['a']],
  ])('in %j are those of %j', (text, names) => {
    expect([...extractOwnAttributes(text).keys()].toSorted()).toEqual(names);
  });
});

describe('a byte order mark', () => {
  test.each([
    ['\u{FEFF}[appendix]\n= Extra', ['1 Extra']],
    ['\u{FEFF}[source]\n$ q\n[appendix]\n== Not', []],
  ])('hides no attributes in %j', (text, titles) => {
    expect(titlesOf(text)).toEqual(titles);
  });
});

describe('StyleAbove', () => {
  test('is read by a copy without a change of the first', () => {
    const above = new StyleAbove();
    above.add('[discrete]');
    const copy = above.copy();
    copy.clear();
    expect([above.isDiscrete(), above.isStyled(), copy.isDiscrete(), copy.isStyled()]).toEqual([true, true, false, false]);
  });

  test('keeps a discrete heading at its level, and a title moved above the first at least at 1', () => {
    const above = new StyleAbove();
    above.add('[preface]');
    expect(above.levelOf(-1, false, isBook)).toBe(1);
    above.add('[float]');
    expect(above.levelOf(-1, false, isBook)).toBe(-1);
  });
});
