# Contract: Reading and editing a theme

**Owner**: reading and the chain in `packages/shared/src/print-appearance`; edits in `apps/web/src/lib/theme-editing`. All functions are pure.

```ts
readThemeSource(text): ThemeSource                            // from the parser's one reading of the text
loadThemeChain({ path, text, resolvePath, readTheme }): ThemeChain
    // resolvePath: (fromPath, target) => projectPath | undefined, undefined when it leaves the project
    // readTheme: (projectPath) => string | undefined
effectiveSettings({ source, chain, facts, projectOptions }): ReadonlyMap<string, EffectiveSetting>
planThemeEdit(text, edit, { facts, settings, families }): { edits: TextEdit[] } | { refused: Reason }
previewThemeChange(theme, edit): { changes: ChangedValue[]; chain: ThemeChain } | { refused: Reason }
    // what would look different, with another parent or with values that follow theirs again
```

**Guarantees of `planThemeEdit`**

1. Text outside the returned edits is unchanged.
2. After the edits, every setting the edit does not name has the same definition as before. A rename moves the settings of its name, with the same values. This is checked by parsing the result; if it fails, the edit is refused.
3. Setting a value that is already there returns no edits.
4. A setting is changed where it already is, in the spelling already used.
5. A reset, a removed name or a rename refuses, naming the lines, when other definitions in the file are calculated from the value and would lose it. A rename updates those references where the renderer can still follow them.
6. A new value is written as one YAML scalar, or a list of them. No input can add a line, a key or a comment. A name that becomes a key, such as a font family or a role, is encoded the same way and refused when it is empty, longer than 64 characters or has control characters. A role or admonition name must also pass `judgeName`. Names are held in maps, never as properties of plain objects.
7. Edits do not depend on the time, locale or order of calls.

**Applying** (`applyThemeEdit(view, edit)`) is the only way a control changes the file. It refuses without write access or a live document, plans against the view's current text, applies all edits in one transaction and makes it one undo step.

**Fonts and pictures**: `collect-referenced-assets.ts` collects them from every theme in the chain, for the sample and for exports, resolved from the selected theme's folder.

**Parent files**: `loadThemeChain` reads no files and checks no paths itself. The web app passes its sandbox path resolver as `resolvePath` and the auxiliary text cache as `readTheme`. A parent the cache does not hold is `missing` and carries its project path, so the cache can fetch it if the project has it, whatever its `.yml` name.

**Limits**: a chain has at most 32 files and about 1,000 entries, since a theme that is read again reports its names again. All its files share one size limit and one expansion limit, the ones the parser applies to a single file today.

**Agreement with the renderer**: an engine test compares `effectiveSettings` with the engine's own loaded theme for every theme in the repository and for chains by path, by name, as a list, with `!important`, repeated and circular.
