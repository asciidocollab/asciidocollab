/**
 * Finds the first item that has something all items behind it have as well.
 *
 * @param items - The items, in order.
 * @param has - Whether an item has it.
 * @returns The index of the item, or how many there are where none has it.
 */
export function firstThat<Item>(items: readonly Item[], has: (item: Item) => boolean): number {
  let [low, high] = [0, items.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (has(items[middle])) high = middle;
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
