/**
 * A `{name}` attribute reference in a macro target / value. Names are case-insensitive.
 * The negative lookbehind excludes `\{name}` — backslash escapes the reference so
 * Asciidoctor emits a literal `{name}` instead of the value (AsciiDoc escape semantics).
 */
const ATTR_REF_RE = /(?<!\\)\{([A-Za-z0-9][\w-]*)\}/g;

/** An assignment in a text: `{set:name:value}`, or `{set:name!}` that takes the attribute away. */
export const INLINE_SET_RE = /\{set:([A-Za-z0-9][\w-]*)(?:!|:([^{}]*))\}/g;

/**
 * The character-replacement attributes every Asciidoctor document defines unless it overrides them.
 * `{startsb}` and `{endsb}` are how a hand-written `include::` or `image::` target spells a bracket the
 * macro syntax cannot hold, so the readers in the app must know them as Asciidoctor does.
 */
const BUILT_IN_CHARACTER_ATTRIBUTES: ReadonlyMap<string, string> = new Map([
  ['blank', ''],
  ['empty', ''],
  ['sp', ' '],
  ['nbsp', '\u00A0'],
  ['zwsp', '\u200B'],
  ['wj', '\u2060'],
  ['apos', "'"],
  ['quot', '"'],
  ['lsquo', '\u2018'],
  ['rsquo', '\u2019'],
  ['ldquo', '\u201C'],
  ['rdquo', '\u201D'],
  ['deg', '\u00B0'],
  ['plus', '+'],
  ['brvbar', '\u00A6'],
  ['vbar', '|'],
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['startsb', '['],
  ['endsb', ']'],
  ['caret', '^'],
  ['asterisk', '*'],
  ['tilde', '~'],
  ['backslash', '\\'],
  ['backtick', '`'],
  ['two-colons', '::'],
  ['two-semicolons', ';;'],
  ['cpp', 'C++'],
  ['pp', '++'],
]);

/**
 * The text an Asciidoctor built-in character attribute renders as (`nbsp` → a no-break space, `cpp` →
 * `C++`, `empty` → nothing), so a text consumer can read `{nbsp}` the way a reader sees it.
 *
 * @param name - The attribute name, in any case.
 * @returns The built-in value, or `undefined` when `name` is not a built-in character attribute.
 */
export function builtInCharacterAttribute(name: string): string | undefined {
  return BUILT_IN_CHARACTER_ATTRIBUTES.get(name.toLowerCase());
}

/** The most text that references may bring into one line or value; a single one may bring more. */
export const MAX_VALUE_LENGTH = 65_536;

/** How many characters the values of a document may have together, and how many they may bring into its text: several books. */
export const MAX_LENGTH_OF_VALUES = 4 * 1024 * 1024;

/**
 * The value that is kept of an entry. One that all values together have no room for stays as it is written.
 *
 * @param written - The value with its references.
 * @param value - The same with the references replaced.
 * @param others - How many characters the values of the document have so far.
 * @returns One of the two.
 */
export function keptValue(written: string, value: string, others: number): string {
  return others + value.length > MAX_LENGTH_OF_VALUES ? written : value;
}

/** How often the values that references bring in are looked through for more of them. */
const MAX_PASSES = 10;

/**
 * Replace `{name}` attribute references with their values, resolving nested references up to
 * {@link MAX_PASSES} times (a self-referential value therefore cannot loop forever). Names are
 * case-insensitive (Asciidoctor downcases them); Asciidoctor's built-in character attributes
 * (`{startsb}`, `{sp}`, …) apply unless `attributes` overrides them; unknown references are left
 * verbatim so the target simply fails to resolve rather than silently changing, and so are references
 * below the first one that would bring in more than {@link MAX_VALUE_LENGTH} characters.
 *
 * This is the single authority for `{ref}` expansion, shared by the include/image path resolvers
 * (web + domain) and `ifeval` operand resolution so the rule cannot drift between sites.
 *
 * @param target - The raw macro target / value.
 * @param attributes - Attribute name (lowercase) → value map.
 * @param isLeft - Whether references to an attribute stay as they are written; none do without it.
 * @returns The target with all other known attribute references expanded.
 */
export function substitutePathAttributes(target: string, attributes: ReadonlyMap<string, string>, isLeft: (name: string) => boolean = () => false): string {
  let result = target;
  let brought = 0;
  for (let depth = 0; depth < MAX_PASSES; depth += 1) {
    let changed = false;
    result = result.replaceAll(ATTR_REF_RE, (whole, name: string) => {
      const key = name.toLowerCase();
      const value = attributes.get(key) ?? BUILT_IN_CHARACTER_ATTRIBUTES.get(key);
      if (value === undefined || isLeft(key) || (brought > 0 && brought + value.length > MAX_VALUE_LENGTH)) return whole;
      brought += value.length;
      changed = true;
      return value;
    });
    if (!changed) break;
  }
  return result;
}
