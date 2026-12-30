/** What a line is read below, which is compared from one line to the next. */
import { literalInlineRanges } from '../../src';
import { isCommentStyle, VerbatimScope } from '../../src/extraction/text-ranges';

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
