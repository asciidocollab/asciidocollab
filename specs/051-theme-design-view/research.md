# Research: Easier PDF Theme Editing

Measurements marked **M** were made on 2026-12-27 with the vendored asciidoctor-pdf 2.3.24 under native Ruby 3.3.8, rendering one small book per case and comparing it with the same book under `extends: default`.

## R1. Where the facts about settings come from

**Decision**: Three inputs, in rising order of authority.

1. **Official documentation** for the pinned version: the "Key / Value Type / default" tables in `docs/modules/theme/pages/*.adoc` at the tag `v2.3.24`. A script extracts them into a committed file. It downloads the tag's archive only when run by hand, checks it against a recorded checksum, and is never part of a build.
2. **The gem's own source**, as today (`default-theme.yml`, `base-theme.yml`, keys read in `lib/`), extended to keys the converter builds from parts (`theme[%(#{category}_border_width)]`).
3. **A reviewed corrections file**, hand-written, for what the renderer does differently from the documentation. Every entry has a reason, and an engine test proves it.

A setting whose facts none of these establish gets the kind `unknown`, which the editor shows as written.

**Rationale**: The current list is inferred from two example themes plus literal `@theme.x` reads. It therefore misses about 390 documented settings and gives 78 of the 279 shared ones a different kind. The bundled `theming-guide.adoc` is only a pointer to the documentation site, so the tables have to come from the tag.

**Alternatives considered**: *Extending the suffix rules*: they are what produced the wrong kinds. *A hand-written list*: goes stale at the next version. *Reading the site at build time*: builds must not depend on a network.

## R2. What the renderer does with a wrong value

**M**. There are three outcomes, and the message must say which applies.

| Outcome | Measured examples |
|---|---|
| **Ignored**, a fallback is used | unknown `page.size` (A4), `page.layout`, `page.mode`, `text-transform`, border style of a sidebar or thematic break, `table.align`; and `page.margin-left`, which is no setting |
| **Changes the page wrongly**, without a message | `page.margin: big`, `base.font-size: big`, `heading.h2-font-size: big`, `sidebar.border-width: thick`, `footer.vertical-align: weird`, `conum.glyphs: bananas`, `page.initial-zoom: bananas` |
| **Stops the export** | `heading.font-color: red` or `blue-ish`, unknown `font-family`, unknown `font-style`, `base.text-align: middle`, `base.line-height: tall`, `sidebar.padding: lots`, `toc.indent: lots`, `table.border-style: double` |

**Decision**: Each fact carries `onInvalid: 'ignored' | 'misrendered' | 'fails'`, by value kind with exceptions by key. A value that stops the export is an error, the other two are warnings. The text names the consequence ("The PDF cannot be made while this is here", "The PDF uses A4 instead").

**Consequence**: `table.border-style: double` is offered today and breaks the export. `smallcaps` works but is marked as an error today. `justify` on `table.align` has no effect but is offered.

## R3. Proving that accepted words work

**Decision**: An engine test, run with `test:engine` against the shipped wasm engine, checks for every setting with a list of words that (a) no word makes the render fail and (b) each word differs from an invalid one, or is recorded as the default. Independent settings share one render; a setting is rendered alone only to find a culprit.

**Rationale**: **M** a small document takes about 25 ms natively. The wasm engine is slower and degrades when one VM renders many times (`vm-reuse-degradation.mjs`), hence batches and a bounded number of renders per VM. The first task that touches this measures the wasm time; the suite must stay under about one minute, by raising the batch size and not by dropping settings.

**M**, wasm engine, a book with every block type and a theme that changes on each render: 1.5 s to start a VM, 1 s for the first render, then **0.27 to 0.31 s each, with no slowdown over 60 renders** in one VM; 525 MB of memory. So 60 renders for each VM and four VMs side by side give about 240 renders in 20 seconds. One theme sets a value for every setting that does not affect another, so a list of words needs as many renders as its longest list plus one with an invalid word, and not one for each setting.

**Alternatives considered**: *Native Ruby in CI*: faster, but it is not the engine that ships.

## R4. Effective and inherited values

**Decision**: Compute them in TypeScript by extending the cascade in `packages/shared/src/print-appearance`. It already parses themes, resolves `$variables`, arithmetic and deprecated names, and reproduces Ruby's number handling. It gains:

- a **chain loader** that follows `extends` in the renderer's order: parents first, each file loaded once unless marked `!important`, a list applied left to right;
- the **bundled themes** as generated text, for all nine names;
- the loader's **fallbacks** for themes outside the bundled directory (`base_text_align`, `code_font_family` and so on);
- for each key, the **file and line** that supplied the value;
- **fallback keys**, such as `heading.h1-font-color` → `heading.font-color` → `base.font-color`, as facts taken from the converter.

The existing code is extended, never repeated. `parse-theme.ts` holds about 3,100 lines that match Ruby's reading of YAML and its limits, and `resolve-values.ts` the arithmetic. `ThemeSource` is a second result of the **same** parse: it adds source ranges and spellings to the entries the parser already returns. The parser quotes bare colours before parsing, so ranges are mapped back to the member's text.

An engine test compares the result with what `ThemeLoader.load_theme` returns for every theme file kept in the repository and for constructed chains. Where a value cannot be computed, it is `unknown`.

**Rationale**: Controls must answer within 100 ms and also while the sample is rendering, but the engine renders one thing at a time and may be busy for seconds. Asking it for each keystroke is not possible. The comparison test keeps the engine the authority (Constitution XI). This is value display, not PDF generation, so the ban on a JavaScript PDF fallback is not touched.

**Finding, M**: A theme that extends `default` and sets `base.font-size: 20` still has second-level headings at 22 pt and `base.font-size-large` at 13. The renderer calculates a parent's values when it loads the parent, before the child changes anything. Raising the body size therefore does **not** scale the headings. The cascade already works this way, so the values shown are right, but a member will not expect it. The control for a setting that the parent used in calculations says so (spec, Edge Cases).

## R5. Parent themes in the sample, the preview and the export

**M**: `extends: ./p-theme.yml`, `extends: p` and `extends: [default, ./p-theme.yml]` all work. When a parent is missing, the renderer drops the **whole** theme, including the member's own settings, and uses its default theme with only a log message. A circle ends by itself, because each file loads once.

The live sample currently receives only the edited theme, so any theme extending a project file is shown as the default theme. The export receives the text of all project themes, but it too fetches only the fonts and pictures named by the selected theme (`collect-referenced-assets.ts`), so a font declared only in a parent is missing there as well.

**Decision**:

- The sample's snapshot includes every project theme in the chain. They come from the existing auxiliary text cache, which refreshes on every content change. Today it holds only files named `*-theme.yml` or `*-theme.yaml`, while a parent may have any `.yml` name, such as `./colors.yml`. Without that parent the renderer drops the whole theme, so the cache also fetches each project file that a chain names, and those files' own parents. It does not fetch every `.yml` file of the project. The sample, the print-style preview and exports all read this cache, and an export waits until the chain is loaded.
- Fonts and pictures named anywhere in the chain are fetched for the sample and the export. The renderer resolves all of them from the folder of the **selected** theme, not of the parent that names them (`theme.__dir__`), and so does the collector. A theme in another folder that extends the open one therefore may not find a project font that is picked here; the font control says so and names that theme.
- The print-style preview layers the same chain instead of reporting it as unsupported.
- Only `.yml` files can be extended by path: the loader adds `-theme.yml` to any other name, so `./house-theme.yaml` never resolves. A `.yaml` parent is reported, and is not offered as a parent.
- A parent path is resolved by the web app's existing sandbox path resolver, which `loadThemeChain` receives as an input because `packages/shared` cannot import from an app. There is no second path check. Anything outside the project is refused and reported. A chain is limited to 32 files, and all its files **share** one size and expansion allowance, so that 32 files cannot cost 32 times as much.

## R6. Changing one value in the file

**Decision**: A pure function plans the change: `(document text, change) → text edits | refusal`. It finds places through the source ranges of the `yaml` package's syntax tree, which the shared parser already uses. It never prints the document again.

- Value present: replace only the value's range, keeping its quoting style. All-digit colours are quoted.
- Value absent: insert under the deepest existing parent mapping, after its last child, with that mapping's indentation; otherwise add the needed headings at the end.
- One part of a list: replace that element. Shorthand is extended in the renderer's order (1 → 4 equal, 2 → vertical and horizontal, 3 → top, sides, bottom).
- Reset: remove every definition of the same setting in all its spellings, and headings left empty. Comments stay.
- Everything written is encoded as one YAML scalar on one line. Typed text and names read from font files are untrusted: a line break, colon or `#` in them must not become structure.
- Refusal, with a reason, for text that does not parse and for places inside anchors, aliases or merge keys, where one edit would change something else. The YAML view remains available.

After planning, the function applies the edit to a copy and parses it. If any other setting differs, it refuses. This check makes "nothing else changes" hold by construction.

**Alternatives considered**: *`yaml`'s `Document.toString()`*: rewrites spacing and quotes. *The line reader `theme-yaml.ts`*: cannot see lists, several lines, flow mappings or anchors; It stays only for completion at the cursor, where the line is unfinished and does not parse. Warnings, hover and value buttons move to the new reader, so that two readers cannot disagree about a finished document.

## R7. One text, two views

**Decision**: The CodeMirror view stays mounted under both views and is hidden, not destroyed, in Design. Design controls send their edits to it as ordinary transactions. Collaboration, undo, saving and the sample then work as they do for typing, with nothing new to synchronise.

- A programmatic transaction is **not** stopped by a read-only editor, so the one function that applies edits checks write access and the connection state itself.
- Each edit is planned against the current text at the moment it is applied, never against the text the control was drawn from.
- Each edit is its own undo step, and so is one continuous adjustment, such as a held arrow key: `stopCapturing()` on the Yjs undo manager, or `isolateHistory` without collaboration. `collabExtensions` therefore puts its undo manager in the editor's state, where the function that applies edits finds it.
- A colour drag changes only the control's own swatch. The file changes when the picker is released, or after a pause of 400 ms.

**Alternatives considered**: *Editing `Y.Text` directly*: a second write path with its own undo, and none for files without collaboration.

## R8. Controls

| Kind | Control |
|---|---|
| Colour | New `ColourField` in `components/ui`: a swatch button that can show "none", "not accepted" or "calculated", a text field, and `ColourArea`: a strength-and-brightness area, a hue bar and the theme's own colours |
| Font, choice, on/off, page size | `Select`, with an extra row for the file's own value when it is not one of the choices |
| Size, number | `Stepper` with a new typed value, `StepperInput` (role `spinbutton`), and a unit `Select` |
| Four sides | Four of the above, with a switch between "all sides" and "each side" |
| Text, expression, unknown | Text field, showing the calculated result where there is one |

In the YAML popup, a colour shows its `ColourArea` and a choice or font its whole list, so one press reaches the choice.

**Rationale**: `components/AGENTS.md` asks to extend the shared components. The owner asked for the colour area to appear with one press in the YAML view. The browser's own picker cannot do that: it only opens from its own button, looks different on every system, and shows black for "no colour". The area is two sliders and a gradient, small enough to own.

**Changed on 2026-12-27**, with the mockup: this first chose the browser's picker.

**Alternatives considered**: *`react-colorful`* (MIT, small): a consistent look, but another runtime dependency for about a hundred lines, and it would still need our keyboard names, tokens and swatches.

## R9. Controls in the YAML view

**Decision**: A small button after each value whose kind is known, plus `Alt-Enter` at the cursor, opens the control in an `AnchoredPanel`, which gains placement above its anchor when there is no room below. `Escape` closes it and returns to the cursor. Buttons are drawn for visible lines only. The value's text is no longer replaced by a widget, so selecting and copying always see the file's text.

## R10. Remembering the view

**Decision**: The view (`design` or `yaml`) and whether equal values are folded are stored in the browser, like the left panel's tab and the preview panel. They are not part of the account.

**Rationale**: Every existing "which panel do I see" preference works this way. Account storage would need a database migration, an API change and a domain change for a choice made with one click. **Consequence**: a new browser starts in Design again.

## R11. Project options that override the theme

**Decision**: A small table maps project options to settings: page size, page layout and hyphenation. The control says the option's value and that the project's options set it. The sample does not apply these options, as today, and the control says that exports do.

## R12. Project fonts

**M**: A font catalogue without `merge: true` replaces the inherited one and stops the export, because the inherited fonts vanish. A family declared with only a `normal` file also stops the export as soon as bold text appears. A family declared with a single file for all styles works.

**Decision**: Font files are grouped into families by the names inside the files, and by file name when that fails. The names are read by extending `lib/print-preview/font-metrics.ts`, which already reads font tables with bounds checks. A family name is limited to the existing 64 characters. Picking a family writes `font.catalog.merge: true` and all four styles. A missing style points to the closest file that exists, and the member is told which. The declaration and the setting are one edit and one undo step.

If the theme already has a catalogue without `merge` that declares the fonts it uses, the family is added to it and `merge` is not touched.

## R13. A new theme file

**Decision**: Two comment lines and `extends: default`. The parity suite proves that it renders the sample like no theme at all. Existing files are not touched.

**Alternatives considered**: Keeping the copy: rejected by the owner during clarification.

## R14. Names of roles and admonitions

**Decision**: Each family has its own rule, in one function that both views use. A role name has only letters, digits and hyphens, and starts with a letter. It is unique in the theme and its parents, ignoring capitals. A custom admonition's name has letters, digits and underscores instead.

**Rationale** (**M**, theme loaded and read back by the gem's own classes): the renderer cuts `role_<name>_<property>` at the first underscore after the prefix, so inline text ignores a role called `my_role`; `my-role` works. `Warn` and `warn` are two different roles, which is easy to confuse and never needed. When a role block is repeated in one file, the YAML reader keeps only the last one.

Admonitions are the opposite: under `admonition.icon` and `admonition.label` the loader turns hyphens into underscores, while the converter looks for the name as the document has it, so `my-type` is never found and `my_type` is.

A `$variable` always has its hyphens turned into underscores, so no value can refer to a role with a hyphen in its name: `$role-my-role-font-size` stays unresolved. A rename that would break such a reference is refused, with its line.

**Alternatives considered**: Changing underscores to hyphens for the member was rejected, because authors must know the exact name. Updating the documents on a rename was rejected for this delivery, because a theme can serve documents its editor may not change; the member is told instead.

## R15. Where the browser loads the facts from

**Measured** in a production build on 2026-12-27: the theme parser, the cascade and today's facts are in one 171 KB script that **15 pages** load, among them the dashboard, account and administration pages. `@asciidocollab/shared` has a single entry point that re-exports everything, and it is a CommonJS build, so the bundler cannot leave parts out. More than twice as many facts, their names and descriptions, and eight more bundled themes would make each of those pages heavier.

**Decision**: `@asciidocollab/shared/theme` becomes a second entry point, for the facts, the bundled themes and `print-appearance`. The main entry point no longer re-exports them. Only the theme editor and the print-style preview import it. What other code needs, such as `resolveThemePath` and the project's render options, stays in the main one.

**Result**, same measurement after the change: one page loads that code, the project editor.

**Alternatives considered**: *A new package*: a new workspace, layer and diagram for code that has one consumer today. *Loading the theme editor lazily*: does not help, because the main entry point brings the code along anyway.
