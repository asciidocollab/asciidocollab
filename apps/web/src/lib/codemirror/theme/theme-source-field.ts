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

/** Keeps the settings of the file up to date. */
export const themeSourceField = StateField.define<OpenThemeSource>({
  create: ({ doc }) => {
    const source = readThemeSource(doc.toString());
    return { source, problem: source.problem };
  },
  update: (value, { docChanged, changes, state }) => {
    if (!docChanged) return value;
    const source = readThemeSource(state.doc.toString());
    if (source.problem === undefined) return { source };
    return { source: { ...value.source, definitions: moved(value.source.definitions, changes, state.doc), problem: source.problem }, problem: source.problem };
  },
});

/**
 * Get the settings of the file in an editor.
 *
 * @param state - The editor's state, which has to have {@link themeSourceField}.
 * @returns The settings, as last read.
 */
export function openThemeSource(state: EditorState): OpenThemeSource {
  return state.field(themeSourceField);
}
