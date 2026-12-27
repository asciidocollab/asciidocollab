/**
 * @file The settings of the theme file in the editor, and where each one is.
 *
 * Reading a file is work for its whole length, so what needs the settings shares one reading for each
 * change. A file cannot be read at every moment while somebody types. Until it can be again, the last
 * reading is kept, with its places moved along with the text.
 */

import { StateField, type ChangeDesc, type EditorState, type Text } from '@codemirror/state';
import { readThemeSource, type ThemeDefinition, type ThemeSource } from '@asciidocollab/shared/theme';

/** The settings of the file, as last read. */
export interface OpenThemeSource {
  /** Every place, in the text as it is now. */
  readonly source: ThemeSource;
  /** Why the text cannot be read at present, if so. */
  readonly problem?: ThemeSource['problem'];
  /** The last text that could be read. For a file that never could be, it is what can be read of it. */
  readonly readable: string;
}

/** The definitions that are still there after a change, where they are now. */
function moved(definitions: readonly ThemeDefinition[], changes: ChangeDesc, text: Text): ThemeDefinition[] {
  return definitions.flatMap((definition) => {
    const [keyFrom, keyTo] = [changes.mapPos(definition.keyFrom, 1), changes.mapPos(definition.keyTo, -1)];
    if (keyFrom >= keyTo) return [];
    const valueFrom = changes.mapPos(definition.valueFrom, -1);
    const valueTo = Math.max(valueFrom, changes.mapPos(definition.valueTo, 1));
    // The pieces of a list are of no use without a reading of the list.
    return [{ ...definition, parts: undefined, keyFrom, keyTo, valueFrom, valueTo, line: text.lineAt(keyFrom).number, text: text.sliceString(valueFrom, valueTo) }];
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
function readPiece(text: string): { readonly definitions: readonly ThemeDefinition[]; readonly readable: string } {
  let lines = text.trimEnd().split('\n');
  for (let cuts = 0; cuts <= MOST_CUTS; cuts += 1) {
    const readable = lines.join('\n');
    const { definitions, problem } = readThemeSource(readable);
    if (problem === undefined) return { definitions, readable };
    // What is not closed is noticed only below it.
    lines = lines.slice(0, Math.min(problem.line ?? lines.length, lines.length) - 1);
  }
  return { definitions: [], readable: '' };
}

/**
 * Read a theme file, also one with a mistake in it.
 *
 * @param text - The whole file.
 * @returns Its settings. With a mistake they are those of the parts that can be read by themselves.
 */
export function readOpenTheme(text: string): OpenThemeSource {
  const source = readThemeSource(text);
  const { problem } = source;
  if (problem === undefined) return { source, readable: text };
  let line = 0;
  const pieces: string[] = [];
  const definitions = sectionsOf(text).flatMap((section) => {
    const before = line;
    line += section.text.split('\n').length - 1;
    const { definitions: found, readable } = readPiece(section.text);
    pieces.push(readable);
    return found.map((definition) => placedAt(definition, section.from, before));
  });
  return { source: { ...source, definitions }, problem, readable: pieces.join('\n') };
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
  update: (value, { docChanged, changes, state }) => {
    if (!docChanged) return value;
    const text = state.doc.toString();
    const { problem, ...source } = readThemeSource(text);
    if (problem === undefined) return { source, readable: text };
    const definitions = moved(value.source.definitions, changes, state.doc);
    // It is another file when nothing is left of the one before.
    return definitions.length === 0 ? readOpenTheme(text) : { source: { ...value.source, definitions, problem }, problem, readable: value.readable };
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
export function settingsWithPlace({ source }: OpenThemeSource, text: Pick<Text, 'sliceString'>): readonly ThemeDefinition[] {
  return source.definitions.filter(({ path, keyFrom, keyTo, indirect }) => !indirect || text.sliceString(keyFrom, keyTo).replaceAll(/^["']|["']$/g, '') === path.at(-1));
}
