import { attributesAtLines } from '../src/attributes-at-lines';
import { workOf } from './reader/work';

const valueAt = (content: string, line: number): string | undefined => attributesAtLines(content, new Set([line]), new Map()).call(null, line).text.get('a');

describe('attributesAtLines', () => {
  it('finds what holds at a line, and above the whole value of an entry that goes on over it', () => {
    const content = ':a: 1\n\nText\n\n:a: 2 \\\nthree \\\nfour\n\nText';
    expect([3, 5, 6, 7, 9].map((line) => valueAt(content, line))).toEqual(['1', '1', '1', '1', '2 three four']);
  });

  it('finds what holds at several lines of one cell in a table within a cell', () => {
    const at = attributesAtLines('|===\na|\n!===\na!\n:a: 1\n\nText\n!===\n|===', new Set([5, 7]), new Map());
    expect([5, 7].map((line) => [at(line).blocks.get('a'), at(line).text.get('a')])).toEqual([[undefined, undefined], ['1', '1']]);
  });

  it('goes over the lines once, however many of them it is asked about', () => {
    const work = [100, 400].map((count) => {
      const asked = new Set(Array.from({ length: count }, (_, index) => index + 3));
      return workOf(() => {
        const at = attributesAtLines(`:a: 1\n\n${'Text \\\n'.repeat(count)}`, asked, new Map());
        for (const line of asked) at(line);
      });
    });
    expect(work[1] / work[0]).toBeLessThan(6);
  });
});
