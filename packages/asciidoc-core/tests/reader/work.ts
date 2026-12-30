type Method = (this: unknown, ...given: unknown[]) => unknown;

/** How much a call of a built-in looks at, once it is done. */
type Cost = (self: unknown, given: readonly unknown[], result: unknown) => number;

const sizeOf = (value: unknown): number => (typeof value === 'string' || Array.isArray(value) ? value.length : 1);
const numberOr = (value: unknown, other: number): number => (typeof value === 'number' ? value : other);
const sizeOfResult: Cost = (_, __, result) => sizeOf(result);
const sizeOfAll: Cost = (self) => sizeOf(self);

/** From where it starts to what it finds, or to the end where it finds nothing. */
const untilFound: Cost = (self, given, result) => 1 + Math.max(0, (result === -1 ? sizeOf(self) : numberOr(result, 0)) - numberOr(given[1], 0));

/** From where the pattern goes on to the end of what it finds. One that does not find anything has looked at the rest, unless it is tied to its start. */
function untilMatched(self: unknown, given: readonly unknown[], result: unknown): number {
  const text = String(given[0]);
  if (Array.isArray(result) && 'index' in result) return 1 + sizeOf(result[0]);
  if (!(self instanceof RegExp) || self.sticky || self.source.startsWith('^')) return 1;
  return 1 + text.length;
}

/** The built-ins that go through characters or items, by what they belong to. */
const BUILT_INS: ReadonlyArray<readonly [object, Readonly<Record<string, Cost>>]> = [
  [String.prototype, { indexOf: untilFound, includes: sizeOfAll, split: sizeOfAll, trim: sizeOfResult, trimEnd: sizeOfResult, repeat: sizeOfResult }],
  [RegExp.prototype, { exec: untilMatched }],
  [Array.prototype, { slice: sizeOfResult, concat: sizeOfResult, join: sizeOfResult, includes: sizeOfAll, indexOf: untilFound, reverse: sizeOfAll }],
  [Map.prototype, { set: () => 1, get: () => 1 }],
  [Set.prototype, { add: () => 1 }],
];

/** Those that call something for each item, which is counted. */
const WITH_CALLBACK = ['every', 'filter', 'find', 'findIndex', 'findLast', 'findLastIndex', 'flatMap', 'map', 'reduce', 'some', 'forEach'] as const;

/**
 * Counts what is done, where the time it takes would depend on what else the machine does.
 *
 * @param run - What to look at. What it does within one pattern is not seen.
 * @returns How many characters and items the built-ins have gone through, copies among them.
 */
export function workOf(run: () => void): number {
  let work = 0;
  const undo: Array<() => void> = [];
  const replace = (owner: object, name: string | symbol, around: (original: Method) => Method): void => {
    const known = Object.getOwnPropertyDescriptor(owner, name);
    if (known === undefined || typeof known.value !== 'function') throw new Error(`There is no ${String(name)}`);
    undo.push(() => Object.defineProperty(owner, name, known));
    Object.defineProperty(owner, name, { ...known, value: around(known.value) });
  };
  for (const [owner, costs] of BUILT_INS) {
    for (const [name, cost] of Object.entries(costs)) {
      replace(owner, name, (original) => function counted(this: unknown, ...given) {
        const result = Reflect.apply(original, this, given);
        work += cost(this, given, result);
        return result;
      });
    }
  }
  for (const name of WITH_CALLBACK) {
    replace(Array.prototype, name, (original) => function counted(this: unknown, callback, ...given) {
      if (typeof callback !== 'function') return Reflect.apply(original, this, [callback, ...given]);
      return Reflect.apply(original, this, [function each(this: unknown, ...item: unknown[]): unknown {
        work++;
        return Reflect.apply(callback, this, item);
      }, ...given]);
    });
  }
  replace(Array.prototype, Symbol.iterator, (original) => function counted(this: unknown, ...given) {
    work += sizeOf(this);
    return Reflect.apply(original, this, given);
  });
  try {
    run();
  } finally {
    for (const one of undo) one();
  }
  return work;
}
