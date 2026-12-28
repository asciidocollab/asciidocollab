/**
 * @file The settings of the theme file in the editor, and where each one is.
 *
 * Reading a file is work for its whole length, so what needs the settings shares one reading for each
 * change. A file cannot be read at every moment while somebody types. Until it can be again, the last
 * reading is kept, with its places moved along with the text.
 */

import { StateField, type ChangeDesc, type EditorState, type Text } from '@codemirror/state';
import { readThemeSource, type ThemeDefinition, type ThemeSource } from '@asciidocollab/shared/theme';

/** A setting of the file in the editor. */
export interface OpenThemeDefinition extends ThemeDefinition {
  /** Whether its part of the file was changed since it could be read, so that its name and value may be others now. */
  readonly isOutdated?: boolean;
}

/** The settings of the file, as last read. */
export interface OpenThemeSource {
  /** Every place, in the text as it is now. */
  readonly source: Omit<ThemeSource, 'definitions'> & { readonly definitions: readonly OpenThemeDefinition[] };
  /** Why the text cannot be read at present, if so. */
  readonly problem?: ThemeSource['problem'];
  /** The last text that could be read. For a file that never could be, it is what can be read of it. */
  readonly readable: string;
}

/** Whether a name in the file is that of the setting, and not that of what brings it in. */
function isOwnName(written: string, path: readonly string[]): boolean {
  return written.replaceAll(/^["']|["']$/g, '') === path.at(-1);
}

/** What a text comes to as the value of a setting, or nothing for one that cannot be told by itself. */
function valueOf(name: string, text: string): unknown {
  const { definitions } = readThemeSource(`${name}: ${text}`);
  return definitions.length === 1 && definitions[0].path.length === 1 ? definitions[0].value : undefined;
}

/** Find the last of some places in order that is not behind another place, or the first of them. */
function indexAt(place: number, starts: readonly number[]): number {
  let [low, high] = [0, starts.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts[middle] <= place) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Get the way of places through a change, as `changes.mapPos` has it. That looks at every changed range for
 * each place, and there can be thousands of both.
 *
 * @param changes - The change.
 * @returns Where a place is after it, and on which side of a text that is put there: before it for -1, behind it for 1.
 */
export function placesThrough(changes: ChangeDesc): (place: number, side: -1 | 1) => number {
  const ranges: { readonly from: number; readonly to: number; readonly newFrom: number; readonly newTo: number }[] = [];
  changes.iterChangedRanges((from, to, newFrom, newTo) => ranges.push({ from, to, newFrom, newTo }), true);
  const starts = ranges.map(({ from }) => from);
  return (place, side) => {
    if (ranges.length === 0 || place < starts[0]) return place;
    let index = indexAt(place, starts);
    // A text can be put in right before another one that goes.
    while (side < 0 && index > 0 && starts[index - 1] === place) index -= 1;
    const { from, to, newFrom, newTo } = ranges[index];
    const isInside = place < to || (place === to && from === to);
    if (!isInside) return place - to + newTo;
    if (from === to) return side < 0 ? newFrom : newTo;
    return place === from || side < 0 ? newFrom : newTo;
  };
}

/** The definitions that are still there after a change, where they are now. */
function moved(definitions: readonly OpenThemeDefinition[], changes: ChangeDesc, before: Text, text: Text): OpenThemeDefinition[] {
  const placeOf = placesThrough(changes);
  // Every setting that a merge brings in has the whole merge as its text, which can be long.
  const places = new Map<string, Pick<ThemeDefinition, 'valueFrom' | 'valueTo' | 'text'> & { readonly isSame: boolean }>();
  const placeOfValue = ({ valueFrom: from, valueTo: to, text: old }: ThemeDefinition) => {
    const key = `${from} ${to}`;
    const known = places.get(key);
    if (known !== undefined) return known;
    const valueFrom = placeOf(from, -1);
    const valueTo = Math.max(valueFrom, placeOf(to, 1));
    const written = text.sliceString(valueFrom, valueTo);
    const place = { valueFrom, valueTo, text: written, isSame: written === old };
    places.set(key, place);
    return place;
  };
  return definitions.flatMap((definition) => {
    const { indirect, path } = definition;
    const [keyFrom, keyTo] = [placeOf(definition.keyFrom, 1), placeOf(definition.keyTo, -1)];
    if (keyFrom >= keyTo) return [];
    const { isSame, ...place } = placeOfValue(definition);
    const isInPlace = isSame || !indirect || isOwnName(before.sliceString(definition.keyFrom, definition.keyTo), path);
    const value = isSame ? definition.value : (isInPlace ? valueOf(path.at(-1) ?? '', place.text) : undefined);
    // The pieces of a list are of no use without a reading of the list.
    return [{ ...definition, ...place, value, parts: undefined, keyFrom, keyTo, line: text.lineAt(keyFrom).number }];
  });
}

/** The start of a name at the left edge. */
const TOP_LEVEL_NAME = /^[^\s#]/;

/** The pieces of a file that can be read each by itself, and where they start. */
function sectionsOf(text: string): { readonly text: string; readonly from: number }[] {
  const lines = text.split(/(?<=\n)/);
  const sections: { text: string; from: number }[] = [];
  let from = 0;
  for (const line of lines) {
    const open = sections.at(-1);
    if (open === undefined || TOP_LEVEL_NAME.test(line)) sections.push({ text: line, from });
    else open.text += line;
    from += line.length;
  }
  return sections;
}

/** How often a piece is tried again without the lines from its mistake on. */
const MOST_CUTS = 4;

/** The settings of a piece of a file, or of the lines in it above a mistake, and those lines. */
function readPiece(text: string): { readonly definitions: readonly ThemeDefinition[]; readonly readable: string; readonly isBroken: boolean } {
  let lines = text.trimEnd().split('\n');
  for (let cuts = 0; cuts <= MOST_CUTS; cuts += 1) {
    const readable = lines.join('\n');
    const { definitions, problem } = readThemeSource(readable);
    if (problem === undefined) return { definitions, readable, isBroken: cuts > 0 };
    // What is not closed is noticed only below it.
    lines = lines.slice(0, Math.min(problem.line ?? lines.length, lines.length) - 1);
  }
  return { definitions: [], readable: '', isBroken: true };
}

/** How much of a file is read in parts. No longer theme can be read as a whole either. */
const MOST_CHARACTERS_IN_PARTS = 512 * 1024;

/** The most parts with a mistake that are looked at for each change to a file of which nothing can be read. */
const MOST_BROKEN_PARTS = 1000;

/** The most that are looked at when a file is read for the first time, which is about a second of work. */
const MOST_BROKEN_PARTS_AT_FIRST = 10_000;

/**
 * Read a theme file, also one with a mistake in it.
 *
 * @param text - The whole file.
 * @returns Its settings. With a mistake they are those of the parts that can be read by themselves.
 */
export function readOpenTheme(text: string): OpenThemeSource {
  return withParts(text, readThemeSource(text), MOST_BROKEN_PARTS_AT_FIRST);
}

/** Complete the reading of a file with its parts when it has a mistake, up to so many that have one. */
function withParts(text: string, source: ThemeSource, mostBroken: number): OpenThemeSource {
  const { problem } = source;
  if (problem === undefined) return { source, readable: text };
  let line = 0;
  let broken = 0;
  const pieces: string[] = [];
  const definitions = sectionsOf(text).flatMap((section) => {
    const before = line;
    line += section.text.split('\n').length - 1;
    if (broken >= mostBroken || section.from >= MOST_CHARACTERS_IN_PARTS) return [];
    const { definitions: found, readable, isBroken } = readPiece(section.text);
    broken += Number(isBroken);
    pieces.push(readable);
    return found.map((definition) => placedAt(definition, section.from, before));
  });
  return { source: { ...source, definitions }, problem, readable: pieces.join('\n') };
}

/** Read the parts of a file again that were changed. In one that still cannot be read, nothing is known for certain. */
function withChangedParts(definitions: readonly OpenThemeDefinition[], changes: ChangeDesc, text: string): readonly OpenThemeDefinition[] {
  const sections = sectionsOf(text);
  const starts = sections.map(({ from }) => from);
  // Each definition and each change is looked up once, as a file can have thousands of parts.
  const definitionsOf = sections.map((): OpenThemeDefinition[] => []);
  for (const definition of definitions) definitionsOf[indexAt(definition.keyFrom, starts)].push(definition);
  const changed = new Set<number>();
  changes.iterChangedRanges((_fromBefore, _toBefore, start, end) => {
    // A change right behind a part may belong to it.
    for (let index = indexAt(start - 1, starts); index < starts.length && starts[index] <= end; index += 1) changed.add(index);
  });
  let line = 0;
  return sections.flatMap(({ text: section, from }, index) => {
    const before = line;
    line += section.split('\n').length - 1;
    const present = definitionsOf[index];
    if (!changed.has(index)) return present;
    const read = readThemeSource(section);
    if (read.problem === undefined) return read.definitions.map((definition) => placedAt(definition, from, before));
    return present.map((definition) => ({ ...definition, isOutdated: true }));
  });
}

/** A setting of a piece of a file, with its place in the whole one. */
function placedAt(definition: ThemeDefinition, offset: number, linesBefore: number): ThemeDefinition {
  const { keyFrom, keyTo, valueFrom, valueTo, line, replacedBy, parts } = definition;
  return {
    ...definition,
    keyFrom: keyFrom + offset,
    keyTo: keyTo + offset,
    valueFrom: valueFrom + offset,
    valueTo: valueTo + offset,
    line: line + linesBefore,
    ...(replacedBy === undefined ? {} : { replacedBy: replacedBy + linesBefore }),
    ...(parts === undefined ? {} : { parts: parts.map((part) => ({ ...part, from: part.from + offset, to: part.to + offset })) }),
  };
}

/** Keeps the settings of the file up to date. */
export const themeSourceField = StateField.define<OpenThemeSource>({
  create: ({ doc }) => readOpenTheme(doc.toString()),
  update: (value, { docChanged, changes, startState, state }) => {
    if (!docChanged) return value;
    const text = state.doc.toString();
    const read = readThemeSource(text);
    const { problem } = read;
    if (problem === undefined) return { source: read, readable: text };
    const definitions = moved(value.source.definitions, changes, startState.doc, state.doc);
    // It is another file when nothing is left of the one before.
    if (definitions.length === 0) {
      const isStillUnread = value.problem !== undefined && value.source.definitions.length === 0;
      return withParts(text, read, isStillUnread ? MOST_BROKEN_PARTS : MOST_BROKEN_PARTS_AT_FIRST);
    }
    return { source: { ...value.source, definitions: withChangedParts(definitions, changes, text), problem }, problem, readable: value.readable };
  },
});

/**
 * Get the settings of the file in an editor.
 *
 * @param state - The editor's state. With {@link themeSourceField} in it, the file is not read once more.
 * @returns The settings, as last read.
 */
export function openThemeSource(state: EditorState): OpenThemeSource {
  return state.field(themeSourceField, false) ?? readOpenTheme(state.doc.toString());
}

/**
 * Get the settings that stand in the file under their own names.
 *
 * @param opened - The settings of the file.
 * @param text - The file, or how to read a part of it.
 * @returns The settings, without those that a merge or a repeated block brings in, which have no place of their own.
 */
export function settingsWithPlace({ source }: OpenThemeSource, text: Pick<Text, 'sliceString'>): readonly OpenThemeDefinition[] {
  return source.definitions.filter(({ path, keyFrom, keyTo, indirect }) => !indirect || isOwnName(text.sliceString(keyFrom, keyTo), path));
}
