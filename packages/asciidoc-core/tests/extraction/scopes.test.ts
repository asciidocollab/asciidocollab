/** The followers the editor walks a document with, which it copies and puts back around a region that is left out. */
import { HeaderScope, LineScope, ListScope, literalInlineRanges } from '../../src';
import { isCommentStyle, VerbatimScope } from '../../src/extraction/text-ranges';

describe('a copy of a follower', () => {
  test('of the header reads on by itself', () => {
    const header = new HeaderScope();
    header.readTitle(true);
    const copy = header.copy();
    copy.readBlank();
    expect([header.isAuthorNext(), copy.isAuthorNext()]).toEqual([true, false]);
    expect([header.takesLine('[x]'), copy.takesLine('[x]')]).toEqual([true, false]);
  });

  test('of a list reads on by itself', () => {
    const list = new ListScope();
    list.startBlock('* a');
    const copy = list.copy();
    copy.openBlock();
    expect([list.isOpen(), copy.isOpen()]).toEqual([true, false]);
    expect([list.isLeft(), copy.isLeft()]).toEqual([false, true]);
  });
});

describe('the header', () => {
  test('takes the two lines under the title for the author and the revision, whatever they look like', () => {
    const header = new HeaderScope();
    expect(header.takesLine('[x]')).toBe(false);
    header.readTitle(true);
    expect(['[x]', ':a: b', '// c', '[y]', '[z]'].map((line) => header.takesLine(line))).toEqual([true, false, false, true, false]);
  });

  test('names the kind of the document until it is over', () => {
    const header = new HeaderScope();
    header.readRevision(':doctype: book ');
    header.readTitle(true);
    header.readText();
    expect(header.readRevision('v1')).toBe(true);
    expect([header.doctype(), header.isOver()]).toEqual(['book', false]);
    header.readRevision(':doctype: article');
    header.readBlank();
    header.readRevision(':doctype: book');
    expect([header.doctype(), header.isOver()]).toEqual(['article', true]);
  });

  test('ends at a block, but not at a comment', () => {
    const header = new HeaderScope();
    header.readTitle(true);
    header.readFence('////');
    expect(header.isAuthorNext()).toBe(true);
    header.readFence('----');
    expect([header.isAuthorNext(), header.takesLine('[x]')]).toEqual([false, false]);
  });

  test.each([
    ['[[top]]', true], ['[.red]', true], ['[id=top]', true], ['[""]', true], [':a: b', true], ['ifdef::x[]', true],
    ['[abstract]', false], ['.Title', false],
  ])('may still have its title below %j: %s', (line, isTitleNext) => {
    const header = new HeaderScope();
    header.readRevision(line);
    expect(header.isTitleNext()).toBe(isTitleNext);
  });
});

test('the fence of the block around an open one ends both', () => {
  const lines = new LineScope();
  for (const line of ['====', '----', 'a']) lines.read(line);
  lines.endBlock('====');
  expect(lines.read(':a: b')).toMatchObject({ place: 'start', isLiteral: false });
});

describe('the blocks a line stands in', () => {
  test('are compared by a copy that reads on by itself', () => {
    const blocks = new VerbatimScope();
    blocks.read('[foo]');
    const copy = blocks.copy();
    expect(copy.standing()).toBe(blocks.standing());
    copy.read('  a');
    expect(copy.standing()).not.toBe(blocks.standing());
    expect(copy.openBlocks()).toBe(blocks.openBlocks());
    copy.read('');
    copy.read('----');
    expect([blocks.isOpen(), copy.isOpen()]).toEqual([false, true]);
    expect(copy.openBlocks()).not.toBe(blocks.openBlocks());
  });

  test.each([['[comment]', true], ['[source]', false], ['comment', false]])('are a comment below %j: %s', (line, isComment) => {
    expect(isCommentStyle(line)).toBe(isComment);
  });

  test('hold text in dollar signs, which shows as it is', () => {
    expect(literalInlineRanges('a $$b {c}$$ d $$ e', [])).toEqual([{ from: 2, to: 11 }]);
  });
});
