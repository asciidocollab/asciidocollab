# Contract: Reading and editing a theme

**Owner**: reading and the chain in `packages/shared/src/print-appearance`; edits in `apps/web/src/lib/theme-editing`. All functions are pure.

```ts
readThemeSource(text): ThemeSource
loadThemeChain({ path, text, readTheme }): ThemeChain        // readTheme: (projectPath) => string | undefined
effectiveSettings(source, chain, facts, projectOptions): ReadonlyMap<string, EffectiveSetting>
planThemeEdit(text, edit, facts): { edits: TextEdit[] } | { refused: Reason }
previewParentChange(source, chain, edit): ChangedValue[]     // what would look different
```

**Guarantees of `planThemeEdit`**

1. Text outside the returned edits is unchanged.
2. After the edits, every other setting has the same definition as before. This is checked by parsing the result; if it fails, the edit is refused.
3. Setting a value that is already there returns no edits.
4. A setting is changed where it already is, in the spelling already used.
5. A reset refuses, naming the lines, when other definitions in the file are calculated from the value and would lose it.
6. A new value is written as one YAML scalar, or a list of them. No input can add a line, a key or a comment. A name that becomes a key, such as a font family or a role, is encoded the same way and refused when it is empty, longer than 64 characters or has control characters. A role name is also limited to letters, digits and hyphens, starting with a letter, and is unique as contracts/ui.md says. Names are held in maps, never as properties of plain objects.
7. Edits do not depend on the time, locale or order of calls.

**Applying** (`applyThemeEdit(view, edit)`) is the only way a control changes the file. It refuses without write access or a live document, plans against the view's current text, applies all edits in one transaction and makes it one undo step.

**Limits**: a chain has at most 32 files. The parser's size limit applies to each file, and the expansion limits apply to the chain as a whole.

**Agreement with the renderer**: an engine test compares `effectiveSettings` with the engine's own loaded theme for every theme in the repository and for chains by path, by name, as a list, with `!important`, repeated and circular.
