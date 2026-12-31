import { namesByEnds } from '../../../src/use-cases/content/names-by-ends';

describe('names that are known by their ends', () => {
  it.each<[string, Array<[string, string]>, string[]]>([
    ['one pair', [['part-', '.txt']], ['part-.txt', 'part-1.txt']],
    ['several ends of one start', [['part-', '.txt'], ['part-', '.csv'], ['part-', '.txt']], ['part-.txt', 'part-1.txt', 'part-1.csv']],
    ['starts of several lengths', [['p', '1.csv'], ['part-', '.txt']], ['part-.txt', 'part-1.txt', 'part-1.csv']],
    ['no start', [['', '.csv']], ['part-1.csv', '.csv']],
    ['no end', [['b', '']], ['b']],
    ['nothing known', [['', '']], ['part-.txt', 'part-1.txt', 'part-1.csv', 'b', '.csv', '']],
    ['nothing asked for', [], []],
  ])('are found with %s', (_what, ends, found) => {
    expect(['part-.txt', 'part-1.txt', 'part-1.csv', 'b', '.csv', ''].filter(namesByEnds(ends))).toEqual(found);
  });

  it('are not compared with each of many pairs', () => {
    const compared = jest.spyOn(String.prototype, 'startsWith');
    const isMeant = namesByEnds(Array.from({ length: 50_000 }, (_, index) => [`q${index}`, 'z.txt'] as const));
    expect(Array.from({ length: 100 }, (_, index) => `q${index * 700}-z.txt`).filter(isMeant)).toHaveLength(100);
    expect(compared).not.toHaveBeenCalled();
    compared.mockRestore();
  });
});
