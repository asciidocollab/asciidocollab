/**
 * Finds the first item that has something all items behind it have as well.
 *
 * @param items - The items, in order.
 * @param has - Whether an item has it.
 * @returns The index of the item, or how many there are where none has it.
 */
export const firstThat = <Item>(items: readonly Item[], has: (item: Item) => boolean): number => firstNumber(items.length, (index) => has(items[index]));

/**
 * Finds the first number that has something all numbers behind it have as well.
 *
 * @param count - The number behind the last one.
 * @param has - Whether a number has it.
 * @returns The number, or the count where none has it.
 */
export function firstNumber(count: number, has: (number: number) => boolean): number {
  let [low, high] = [0, count];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (has(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** By name, the numbers of the lists that have it, which go up. */
export type NumbersByName = ReadonlyMap<string, readonly number[]>;

/**
 * Looks up in which lists names are.
 *
 * @param lists - The lists of names.
 */
export function numbersByName(lists: ReadonlyArray<Iterable<string>>): NumbersByName {
  const numbers = new Map<string, number[]>();
  for (const [number, names] of lists.entries()) {
    for (const name of names) {
      const known = numbers.get(name);
      if (known === undefined) numbers.set(name, [number]);
      else known.push(number);
    }
  }
  return numbers;
}

/**
 * Puts together what has the same key.
 *
 * @param items - Each with its key.
 * @returns By key, those that have it, in their order.
 */
export function listsByKey<Key, Item>(items: Iterable<readonly [Key, Item]>): ReadonlyMap<Key, readonly Item[]> {
  const lists = new Map<Key, Item[]>();
  for (const [key, item] of items) {
    const list = lists.get(key);
    if (list === undefined) lists.set(key, [item]);
    else list.push(item);
  }
  return lists;
}
