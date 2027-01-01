import { BlockAttributes } from '../../src/reader/block-attributes';

describe('the entries above a block', () => {
  it('leave the last value of each attribute, in the order of these, until they are taken', () => {
    const above = new BlockAttributes();
    for (const [name, value] of [['a', '1'], ['b', '2'], ['a', '3']] as const) above.addEntry({ name, value });
    expect(above.isEmpty).toBe(false);
    expect(above.takeEntries()).toEqual([{ name: 'b', value: '2' }, { name: 'a', value: '3' }]);
    expect(above.takeEntries()).toEqual([]);
    expect(above.isEmpty).toBe(true);
  });
});
