const NOT_IN_A_NAME = /[^\p{Alphabetic}\p{N}\p{Pc}-]/gu;

/** The names under which Asciidoctor keeps an attribute that has an older name. */
const CURRENT_NAMES: ReadonlyMap<string, string> = new Map([['numbered', 'sectnums'], ['hardbreaks', 'hardbreaks-option']]);

/**
 * The name under which Asciidoctor keeps an attribute.
 *
 * @param name - The one it is written with, in small letters.
 */
export const currentNameOf = (name: string): string => CURRENT_NAMES.get(name) ?? name;

/**
 * Whether Asciidoctor keeps an attribute under another name than this one.
 *
 * @param name - The one it is written with, in small letters.
 */
export const isOlderName = (name: string): boolean => CURRENT_NAMES.has(name);

/** What the name of an entry says. */
export interface EntryName {
  /** In small letters and without what no name can have. */
  readonly name: string;
  /** Whether the entry unsets the attribute. */
  readonly isUnset: boolean;
}

/**
 * What the name of an attribute entry means (`Parser.storeAttribute`).
 *
 * @param written - The name as it is written, with a `!` before or behind it to unset the attribute.
 * @returns The name, under which Asciidoctor may not keep the attribute.
 */
export function readEntryName(written: string): EntryName {
  const hasMarkBehind = written.endsWith('!');
  const hasMarkBefore = !hasMarkBehind && written.startsWith('!');
  let bare = written;
  if (hasMarkBehind) bare = written.slice(0, -1);
  else if (hasMarkBefore) bare = written.slice(1);
  return { name: bare.replaceAll(NOT_IN_A_NAME, '').toLowerCase(), isUnset: hasMarkBehind || hasMarkBefore };
}

/**
 * Reads the same, with the name Asciidoctor keeps the attribute under.
 *
 * @param written - The name as it is written, with a `!` before or behind it to unset the attribute.
 * @returns What {@link readEntryName} gives, but for an older name the current one.
 */
export function readKeptName(written: string): EntryName {
  const { name, isUnset } = readEntryName(written);
  return { name: currentNameOf(name), isUnset };
}
