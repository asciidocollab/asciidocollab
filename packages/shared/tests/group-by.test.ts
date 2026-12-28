import { groupBy } from '../src';

describe('groupBy', () => {
  it('keeps the order of the keys and of the items', () => {
    expect([...groupBy(['pear', 'fig', 'plum', 'kiwi', 'nut'], ({ length }) => length)]).toEqual([
      [4, ['pear', 'plum', 'kiwi']],
      [3, ['fig', 'nut']],
    ]);
  });

  it('counts having nothing as one key, and gives nothing for nothing', () => {
    expect([...groupBy([{ group: undefined }, {}], ({ group }) => group)]).toEqual([[undefined, [{ group: undefined }, {}]]]);
    expect(groupBy([], String).size).toBe(0);
  });
});
