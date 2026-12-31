import { KeptWithin } from '../../../src/use-cases/agent/kept-within';

/** Things that say when they are dropped. */
function shelf(budget: number) {
  const room = new KeptWithin(budget);
  const there = new Set<string>();
  const put = (name: string, bytes: number): void => {
    there.add(name);
    room.put(name, bytes, () => there.delete(name));
  };
  return { room, there, put };
}

describe('things that are kept within a budget', () => {
  it('go when there is no room, first the one that was used longest ago', () => {
    const { room, there, put } = shelf(100);
    put('a', 40);
    put('b', 40);
    room.use('a');
    put('c', 40);
    expect([...there]).toEqual(['a', 'c']);
    expect(room.bytes).toBe(80);
  });

  it('count once when they are put in again', () => {
    const { room, there, put } = shelf(100);
    put('a', 40);
    put('a', 60);
    put('b', 40);
    expect([...there]).toEqual(['a', 'b']);
    expect(room.bytes).toBe(100);
  });

  it('are not kept, and take nothing from the others, when one alone is too big', () => {
    const { room, there, put } = shelf(100);
    put('a', 40);
    put('b', 40);
    put('b', 101);
    expect([...there]).toEqual(['a']);
    expect(room.bytes).toBe(40);
  });

  it('are not brought back by using one that is gone', () => {
    const { room } = shelf(100);
    room.use('a');
    expect(room.bytes).toBe(0);
  });
});
