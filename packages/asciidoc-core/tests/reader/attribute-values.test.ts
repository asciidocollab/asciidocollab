import { AttributeValues } from '../../src/reader/attribute-values';

const valuesOf = (entries: Readonly<Record<string, string>>): AttributeValues => new AttributeValues(new Map(Object.entries(entries)));

describe('attributes that are copied', () => {
  it('are the same whatever order they were set in, also after one was taken away', () => {
    const one = valuesOf({ a: '1' });
    const copies = [one.copy()];
    for (const name of ['b', 'c', 'd', 'e', 'f']) {
      one.set(name, name);
      copies.push(one.copy());
    }
    for (const name of ['a', 'b', 'c', 'd', 'e']) {
      one.delete(name);
      copies.push(one.copy());
    }
    expect([...one.toMap()]).toEqual([['f', 'f']]);
    expect(one.isSameAs(valuesOf({ f: 'f' }))).toBe(true);
    expect(copies.map((copy) => copy.toMap().size)).toEqual([1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1]);
  });

  it('are told apart by the start of a long value', () => {
    const long = 'x'.repeat(100);
    expect(valuesOf({ a: `a${long}` }).isSameAs(valuesOf({ a: `b${long}` }))).toBe(false);
    expect(valuesOf({ a: `a${long}` }).isSameAs(valuesOf({ a: `a${long}` }))).toBe(true);
  });
});
