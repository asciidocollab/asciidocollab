/** Some values, or null for an attribute that is taken away. Nobody writes to them any more. */
export type ValueLayer = ReadonlyMap<string, string | null>;

/** How many characters at the end of a text its hash is made of: a counter can change a long value again and again. */
const HASHED = 64;

/** Layers whose values have lost the `@` at their end, by what they were made of. */
const UNMARKED = new WeakMap<ValueLayer, ValueLayer>();

function withoutMarks(layer: ValueLayer): ValueLayer {
  const known = UNMARKED.get(layer);
  if (known !== undefined) return known;
  const marked = [...layer].flatMap(([name, value]): Array<[string, string]> => (value?.endsWith('@') ? [[name, value.slice(0, -1)]] : []));
  const unmarked = marked.length === 0 ? layer : new Map([...layer, ...marked]);
  UNMARKED.set(layer, unmarked);
  return unmarked;
}

/** A number two attributes hardly ever have in common. */
function hashOf(name: string, value: string): number {
  let hash = 0x81_1C_9D_C5;
  for (const text of [name, value]) {
    for (let index = Math.max(0, text.length - HASHED); index < text.length; index++) hash = Math.imul(hash ^ Number(text.codePointAt(index)), 0x01_00_01_93);
    hash = Math.imul(hash ^ text.length, 0x01_00_01_93);
  }
  return hash;
}

/** Puts a layer on top of another one. At the bottom nothing is left of what is taken away. */
function merged(below: ValueLayer, above: ValueLayer, isBottom: boolean): ValueLayer {
  const all = new Map(below);
  for (const [name, value] of above) {
    if (isBottom && value === null) all.delete(name);
    else all.set(name, value);
  }
  return all;
}

/**
 * Attributes of which many copies can be made, as each AsciiDoc cell of a table starts with those of its document, and
 * each place where a reading can be gone on with keeps them. The copies share all that was set before they were made.
 */
export class AttributeValues {
  /** What the copies share, the oldest first. Each is larger than the one above it, so that there are few. */
  private layers: readonly ValueLayer[];
  /** The values set since, and null for the attributes taken away. */
  private changed = new Map<string, string | null>();
  /** The sum of the hashes of all values, whatever order they were set in. */
  private hash = 0;
  /** How many characters the values have together. */
  private length = 0;

  /**
   * Starts with some attributes.
   *
   * @param values - Their values by name, which stay as they are.
   */
  constructor(values: ReadonlyMap<string, string> = new Map()) {
    this.layers = values.size === 0 ? [] : [values];
    for (const [name, value] of values) this.noteValue(name, value);
  }

  private noteValue(name: string, value: string): void {
    this.hash = (this.hash + hashOf(name, value)) >>> 0;
    this.length += value.length;
  }

  private forgetValue(name: string, value: string): void {
    this.hash = (this.hash - hashOf(name, value)) >>> 0;
    this.length -= value.length;
  }

  /** How many characters all values have together. */
  get characters(): number {
    return this.length;
  }

  /** The value, null where it was taken away, or undefined where it never was there. */
  private find(name: string): string | null | undefined {
    const changed = this.changed.get(name);
    if (changed !== undefined) return changed;
    for (let index = this.layers.length - 1; index >= 0; index--) {
      const value = this.layers[index].get(name);
      if (value !== undefined) return value;
    }
    return undefined;
  }

  /**
   * Looks for an attribute.
   *
   * @param name - Its name, in small letters.
   * @returns Its value, or undefined where it is not set.
   */
  get(name: string): string | undefined {
    return this.find(name) ?? undefined;
  }

  /**
   * Whether an attribute is set, be it to nothing.
   *
   * @param name - Its name, in small letters.
   * @returns False once it is taken away.
   */
  has(name: string): boolean {
    return this.get(name) !== undefined;
  }

  /**
   * Sets an attribute here, and in none of the copies.
   *
   * @param name - Its name, in small letters.
   * @param value - What it stands for.
   */
  set(name: string, value: string): void {
    const before = this.get(name);
    if (before === value) return;
    if (before !== undefined) this.forgetValue(name, before);
    this.noteValue(name, value);
    this.changed.set(name, value);
  }

  /**
   * Takes an attribute away here, and from none of the copies.
   *
   * @param name - Its name, in small letters.
   */
  delete(name: string): void {
    const before = this.get(name);
    if (before === undefined) return;
    this.forgetValue(name, before);
    this.changed.set(name, null);
  }

  /** The same attributes once more, on which nothing done to these has an effect. */
  copy(): AttributeValues {
    this.share();
    const copy = new AttributeValues();
    copy.layers = this.layers;
    copy.hash = this.hash;
    copy.length = this.length;
    return copy;
  }

  /**
   * Copies them for an AsciiDoc cell, where each value loses the `@` at its end. Only what is copied from that can be
   * compared with it.
   */
  copyWithoutMarks(): AttributeValues {
    const copy = this.copy();
    copy.layers = copy.layers.map((layer) => withoutMarks(layer));
    return copy;
  }

  /** Makes a layer of what was changed. The smaller ones below go into it, so that each value is copied a few times only. */
  private share(): void {
    if (this.changed.size === 0) return;
    const layers = [...this.layers];
    let top: ValueLayer = this.changed;
    for (let below = layers.at(-1); below !== undefined && below.size <= top.size; below = layers.at(-1)) {
      layers.pop();
      top = merged(below, top, layers.length === 0);
    }
    this.layers = [...layers, top];
    this.changed = new Map();
  }

  /**
   * What the copies share, to find out how much memory they take together.
   *
   * @returns The layers. What was changed since the last copy is not among them.
   */
  get shared(): readonly ValueLayer[] {
    return this.layers;
  }

  /**
   * Tells most of those apart that are not the same, without going through them.
   *
   * @param other - Others, which can have been set in another order.
   * @returns False only where something differs.
   */
  maybeSameAs(other: AttributeValues): boolean {
    return this.hash === other.hash;
  }

  /**
   * Whether the same attributes are set to the same values.
   *
   * @param other - Others, which can have been set in another order.
   * @returns False as soon as one differs.
   */
  isSameAs(other: AttributeValues): boolean {
    if (!this.maybeSameAs(other)) return false;
    let common = 0;
    while (common < this.layers.length && this.layers[common] === other.layers[common]) common++;
    // What stands in a layer both have is the same, unless a layer above it says something else.
    return [...this.layers.slice(common), this.changed, ...other.layers.slice(common), other.changed].every((layer) => {
      for (const name of layer.keys()) {
        if (this.get(name) !== other.get(name)) return false;
      }
      return true;
    });
  }

  /** All attributes that are set, by name. */
  toMap(): ReadonlyMap<string, string> {
    const all = new Map<string, string>();
    for (const layer of [...this.layers, this.changed]) {
      for (const [name, value] of layer) {
        if (value === null) all.delete(name);
        else all.set(name, value);
      }
    }
    return all;
  }
}
