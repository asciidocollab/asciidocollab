/** The attributes of a document by name, which knows how long all their values are together. */
export class CountedValues extends Map<string, string> {
  private length = 0;

  /**
   * Starts with some attributes.
   *
   * @param values - Their values by name.
   */
  constructor(values: Iterable<readonly [string, string]> = []) {
    // Not handed on, as `Map` would call `set` before there is anything to count with.
    super();
    for (const [name, value] of values) this.set(name, value);
  }

  /** How many characters all values have together. */
  get characters(): number {
    return this.length;
  }

  /** @inheritdoc */
  override set(name: string, value: string): this {
    this.length += value.length - (this.get(name)?.length ?? 0);
    return super.set(name, value);
  }

  /** @inheritdoc */
  override delete(name: string): boolean {
    this.length -= this.get(name)?.length ?? 0;
    return super.delete(name);
  }

  /** @inheritdoc */
  override clear(): void {
    this.length = 0;
    super.clear();
  }
}
