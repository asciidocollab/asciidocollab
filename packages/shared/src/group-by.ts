/**
 * Put the items of a list together by something they have in common.
 *
 * `Map.groupBy` does the same, but the oldest browsers that the web app supports do not have it.
 *
 * @param items - The list.
 * @param keyOf - Says what an item goes by.
 * @returns Each key with its items. Both keep the order of the list.
 */
export function groupBy<Item, Key>(items: Iterable<Item>, keyOf: (item: Item) => Key): Map<Key, Item[]> {
  const groups = new Map<Key, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  return groups;
}
