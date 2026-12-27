---

description: "Task list for easier PDF theme editing"
---

# Tasks: Easier PDF Theme Editing

**Input**: Design documents from `/specs/051-theme-design-view/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, security-review-plan.md, security-review-tasks.md. The mockup is approved; `contracts/ui.md` describes it.

**Implementation**: Every task MUST be executed via the `/tdd` skill (see Constitution §Implementation
Discipline). Tasks describe WHAT to implement; the skill owns the red-green-refactor cycle. DO NOT split
a deliverable into separate "write test" and "write implementation" tasks — one deliverable = one task.

**Delivery**: one branch, one pull request. Commits follow the phases, and each phase leaves the application working.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: The user story the task belongs to (US1–US6)
- Paths start at the repository root. Tests live under each package's `tests/`, mirroring `src/`. Requirement numbers stay in this file and never enter code or test names.
- Browser tests that render or export a PDF join the PDF engine group in `apps/web/playwright.config.ts`, timing checks the timing group, and tests of account preferences the preferences group (`apps/web/e2e/AGENTS.md`).

---

## Phase 1: Setup

- [X] T001 Extract the official setting tables: `packages/shared/scripts/generate-theme-docs.mjs` downloads the documentation archive for the pinned renderer version only when run by hand (`generate:theme-docs` in `packages/shared/package.json`), checks it against a recorded checksum, reads it as data, and writes `packages/shared/scripts/data/theme-docs.json` with key, kinds, words, default, page and anchor. A `<n>` or `<name>` table becomes one entry per heading level or a family (research R1, FR-000a).
- [X] T002 [P] Measure how long the wasm engine needs for a batch of settings with a throwaway run beside `packages/asciidoc-pdf/tests/integration/vm-reuse-degradation.mjs`, and record batch size and renders per VM in `specs/051-theme-design-view/research.md` R3, so the engine tests stay under about a minute.

- [X] T003 [P] Give `packages/shared/package.json` a second entry point, `./theme` (`packages/shared/src/theme.ts`), for the theme settings, the bundled theme and `print-appearance`, and take them out of the main one; move the imports in `apps/web` and `apps/api/tests/shipped-pdf-extensions.test.ts`. A check fails when the main entry point reaches them again. Measured before and after: pages without a theme no longer load them (research R15).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: correct facts, a reader that follows parents as the renderer does, and an edit that changes one value only. Today's editor already gets better completion, hover and warnings from it.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Facts about settings

- [X] T004 Define the types of a setting in `packages/shared/src/render-config/setting-fact.ts`: `SettingFact`, `ValueForm`, `SettingFamily`, `SettingGroup` with its parts and sides (FR-000c; data-model.md: `SettingFact.forms`, `SettingFact.part`, `SettingFact.side`, `SettingFact.onInvalid`, `SettingFact.source`, `SettingFact.contributedBy`, `ValueForm.choice`, `ValueForm.length`, `ValueForm.number`, `ValueForm.sides`), replacing `packages/shared/src/render-config/theme-descriptor-types.ts` (depends on T003).
- [X] T005 Generate the facts: replace `packages/shared/scripts/generate-theme-descriptors.mjs` with `generate-theme-facts.mjs`, which merges `theme-docs.json`, the vendored gem (also keys the converter builds from parts, `fallsBackTo` and older names) and `packages/shared/src/render-config/theme-fact-corrections.ts`, created here without entries, into `packages/shared/src/render-config/theme-facts.generated.ts`, byte-stable in every locale; move the `prebuild` and `check` scripts in `packages/shared/package.json` and the check in `scripts/ci/artifacts.sh`, add the new script, the documentation file and the corrections to the `pdf-artifacts` paths in `.github/workflows/ci.yml` so that CI runs the check when they change, and keep generating `deprecated-keys.generated.ts` and `page-sizes.generated.ts`. The check also fails when the documentation file is for another version than the gem (contracts/setting-facts.md; data-model.md: `SettingFact.key`, `SettingFact.sameAs`, `SettingFact.fallsBackTo`, `SettingFact.overrides`) (depends on T001, T004).
- [X] T006 Fill `packages/shared/src/render-config/theme-fact-corrections.ts`, with a reason for each entry, starting with `table.border-style`, `table.align`, `text-transform`, `page.size` and `heading.chapter.break-before`; a test fails when a documented setting has neither an agreeing fact nor a correction, and a setting that cannot be established is `unknown` (FR-000b, FR-000e) (depends on T005).
- [X] T007 Compose names and help in `packages/shared/src/render-config/theme-labels.ts` and `theme-descriptions.ts` from a small vocabulary of groups, parts and properties, with hand-written exceptions; every fact has a group, a description, a section and a unique label, and common settings are marked (data-model.md: `SettingFact.group`, `SettingFact.label`, `SettingFact.description`, `SettingFact.section`, `SettingFact.common`, `SettingFact.documentation`) (depends on T005).
- [ ] T008 [P] Give the owner the list of plain names and descriptions for review, and correct `packages/shared/src/render-config/theme-labels.ts` and `theme-descriptions.ts` accordingly. Other tasks do not wait for the answer; the pull request does (depends on T007).
- [X] T009 Replace the lookup in `packages/shared/src/render-config/theme-catalogue.ts` with `themeSettingFacts` and `findSetting`, covering every spelling, older names, families and settings contributed by extensions; move `extension-theme-keys.ts`, the keyword lists of `packages/shared/src/print-appearance/resolve-appearance.ts` and `apps/web/src/hooks/use-theme-settings.ts` to the facts; remove `THEME_SETTINGS`, `themeSetting`, `isKnownThemeKey` and `isPlausibleThemeKey` with every use in `packages/shared`, `apps/web` and `apps/api/tests/shipped-pdf-extensions.test.ts` (FR-000d, FR-000g, FR-020a) (depends on T006, T007).
- [X] T010 Implement `judgeValue` in `packages/shared/src/render-config/judge-theme-value.ts`: accepted, calculated, not accepted with what the PDF does, or not judged; linear-time patterns only; no value in any theme of the repository is marked; and `judgeName` beside it, with a rule for each family (research R14) (data-model.md: `EffectiveSetting.judgement`, `SettingFact.onInvalid`; FR-016a, FR-016c, SC-004a) (depends on T009).
- [X] T011 Prove the facts on the shipped engine in the engine suite of `packages/asciidoc-pdf/`: every accepted word renders and has an effect or is the default, and wrong values have the recorded consequence (research R2, R3, FR-000f, SC-000) (depends on T002, T010).
- [X] T012 Use the facts and `judgeValue` in today's editor: `apps/web/src/lib/codemirror/theme/theme-diagnostics.ts`, `theme-key-hover.ts` (description and accepted values) and `apps/web/src/lib/codemirror/completions/theme-key.ts`; errors where the PDF cannot be made, warnings otherwise, and a name that does nothing, such as `page.margin-left`, names the setting that works; a role or admonition name the PDF cannot use is a warning (depends on T010).

### Reading themes and their parents

- [X] T013 [P] Generate all nine bundled themes into `packages/shared/src/render-config/bundled-themes.generated.ts`, replacing `default-theme.generated.ts` everywhere it is read, from the same generator and gate check (depends on T005).
- [X] T014 Implement `readThemeSource` in `packages/shared/src/print-appearance/theme-source.ts` on the one parse of `parse-theme.ts`, which hands over its document beside the entries: no second reader, the same entries as before, and ranges that point into the member's text although bare colours are quoted before parsing. It gives the source range of every definition, its spelling, parts, parents, declared fonts, definitions and blocks that a later one replaces, unrecognised names and the line of a problem; existing size and expansion limits apply (data-model.md: `ThemeSource.definitions`, `ThemeSource.problem`) (depends on T009).
- [X] T015 Implement `loadThemeChain` in `packages/shared/src/print-appearance/theme-chain.ts`: the renderer's order, `!important`, lists, repeated and circular parents, bundled names, only `.yml` by path, project paths through the sandbox resolver that the caller passes as `resolvePath` (contracts/theme-source.md), 32 files at most and one shared size and expansion allowance; every state is reported (data-model.md: `ThemeChain.state`) and a hostile chain stays within the limits (research R5) (depends on T013, T014).
- [X] T016 Implement `effectiveSettings` in `packages/shared/src/print-appearance/effective-settings.ts` on the existing cascade in `resolve-values.ts`: value, origin with theme and line, fallbacks, equality with the parent, definitions without effect, overrides by parts and by project options, and `unknown` when a parent is missing (data-model.md: `EffectiveSetting.state`, `EffectiveSetting.origin`, `EffectiveSetting.equalsInherited`, `EffectiveSetting.ineffective`, `EffectiveSetting.overriddenBy`, `EffectiveSetting.usedBy`; research R4, R11; FR-019, FR-019a) (depends on T010, T015).
- [X] T017 Compare `effectiveSettings` with the engine's own loaded theme in the engine suite of `packages/asciidoc-pdf/`, for every theme in the repository and for chains by path, by name, as a list, `!important`, repeated and circular, and again after a parent changes (SC-004, SC-004c) (depends on T016).
- [X] T018 [P] Render the live sample with the whole chain in `apps/web/src/components/theme-editor/use-theme-preview.ts`, taking parents from the auxiliary text cache and following their changes. `apps/web/src/lib/pdf/auxiliary-text-cache.ts` also fetches the project files a chain names whatever their `.yml` name, such as `./colors.yml`, with their own parents, and no other `.yml` file; exports in `use-editor-render-pipeline.ts` wait for them, and a test exports a theme with such a parent. The sample updates as soon as a typed change shows today. Its checks for text that does not parse and for missing callout numbers use `readThemeSource` and the chain. `apps/web/src/lib/pdf/collect-referenced-assets.ts` collects the fonts and pictures of the whole chain, from the selected theme's folder, for the sample and for exports (research R5; FR-019b, FR-019c, SC-005). Rebase on origin/main first, since issue #102 touches the same cache (depends on T015).
- [X] T019 [P] Layer the same chain in the print-style preview: `apps/web/src/lib/print-preview/resolve-project-theme.ts` and `packages/shared/src/print-appearance/resolve-appearance.ts`, replacing its list of parents it can layer, still through the same sanitiser (depends on T016).

### Changing one value

- [X] T020 Implement `planThemeEdit` for `set value` and `set part` in `apps/web/src/lib/theme-editing/plan-theme-edit.ts` with every guarantee of contracts/theme-source.md: the value's own range and quoting, insertion under the deepest existing heading, shorthand extended in the renderer's order, names judged by `judgeName`, one encoded YAML scalar, parse-and-compare before returning, and a refusal for anchors, aliases, merge keys and text that does not parse; hostile values, and hostile names that become keys, with line breaks, `:`, `#` or `__proto__`, cannot add structure or reach an object's prototype (data-model.md `ThemeEdit`; FR-013, FR-014, FR-020b, FR-020c) (depends on T014).
- [X] T021 Add `reset`, `follow parent` for several settings and `set parents` to `apps/web/src/lib/theme-editing/plan-theme-edit.ts`: every spelling of the same setting goes, empty headings go, comments stay, more general and more specific settings stay, and a reset that would break calculated values is refused with their lines. For every theme file in the repository, changing or resetting any one setting leaves all unrelated characters as they were (FR-015, FR-020e, SC-003) (depends on T020).
- [X] T022 Move mounting, collaboration and saving out of `apps/web/src/components/theme-editor/theme-editor.tsx` into `use-theme-document.ts` without a change in behaviour, and let `apps/web/src/components/editor/editor-collab-extensions.ts` put the undo manager in the editor's state (research R7).
- [X] T023 Implement `applyThemeEdit` in `apps/web/src/lib/theme-editing/apply-theme-edit.ts`: the only way a control changes the file; refuses without write access or a live document, plans against the current text, one transaction, and one undo step for each edit or for one continuous adjustment of the same setting, with and without collaboration (contracts/theme-source.md, FR-012, FR-021, FR-022, FR-023) (depends on T020, T022).

**Checkpoint**: today's editor has correct completion, hover and warnings, and the sample follows parent themes.

---

## Phase 3: User Story 1 - Set values with controls in the YAML editor (Priority: P1) 🎯 MVP

**Goal**: beside each value, one press opens the control that suits it.

**Independent Test**: change a colour, a font, a size and a fixed choice through their controls; only those values differ in the file, and the sample shows them.

- [X] T024 [P] [US1] Add `ColourArea` in `apps/web/src/components/ui/colour-area.tsx`: strength and brightness, hue bar, given swatches, arrow keys and spoken values; the hue survives grey; tokens only (contracts/ui.md, Colour).
- [X] T025 [US1] Add `ColourField` in `apps/web/src/components/ui/colour-field.tsx`: swatch that shows a colour, none, not accepted or calculated, a code field, "None", and `ColourArea` on one press; a swatch is painted only from a parsed colour, never from the file's text; a drag changes the file on release or after 400 ms, as one undo step (depends on T024).
- [X] T026 [P] [US1] Add `StepperInput` (role `spinbutton`, typed, arrow keys) to `apps/web/src/components/ui/stepper.tsx`, keeping the unit, and use it for sizes and numbers; holding a key or a step button is one continuous adjustment, written to the file when it ends or pauses for 400 ms (research R8, FR-022). Update the `Stepper` rule in `apps/web/src/components/AGENTS.md`, which allows no typed number today.
- [X] T027 [P] [US1] Open `apps/web/src/components/ui/anchored-panel.tsx` above its anchor when there is no room below, and let it hang on a place in the text.
- [X] T028 [US1] Build one control for each value form in `apps/web/src/components/theme-editor/controls/`: colour, font, choice, flag, length, number, sides, pair, image, text, calculated and unknown, each with an inline shape for a popup (whole list or colour area shown); a wrong value is shown as written with nothing selected and stops no other control, and refused input leaves the file unchanged (data-model.md `ValueForm`; FR-005, FR-010, FR-016, FR-016a, FR-016b) (depends on T023, T025, T026).
- [X] T029 [US1] Group the project's font files into families in `apps/web/src/lib/theme-editing/project-fonts.ts`, by names read with `apps/web/src/lib/print-preview/font-metrics.ts` and by file name when that fails; names checked as contracts/theme-source.md guarantee 6 says; damaged files are left out and said to be (research R12).
- [X] T030 [US1] Add `use project font` to `apps/web/src/lib/theme-editing/plan-theme-edit.ts` and the font control: declares all four styles and keeps the fonts already available, in one undo step; says which styles are missing and what replaces them; a font that is not available is shown as such (FR-011, FR-011a, FR-011b) (depends on T021, T028, T029).
- [X] T031 [US1] Put the button after each value and the popup in the YAML view: `apps/web/src/lib/codemirror/theme/theme-value-widgets.ts` and `apps/web/src/components/theme-editor/theme-value-popup.tsx`; visible lines only, `Alt-Enter`, one press to the choices, name, description, message, default, "Reset to default", documentation link, `Escape` back to the cursor, nothing in the way of typing, selecting or copying, read-only without changes; everything today's editor does still works, swatches included, and nothing depends on the Design view (contracts/ui.md, YAML view; FR-003, FR-003a, FR-003b) (depends on T027, T028).
- [X] T032 [US1] Let warnings, hover and value buttons in `apps/web/src/lib/codemirror/theme/` read finished documents only through `readThemeSource`; `theme-yaml.ts` stays for completion alone, and completion, hover and warnings lose nothing they do today (research R6; FR-003) (depends on T014, T031).
- [X] T033 [US1] Prove the story in a browser, in `apps/web/e2e/`: a colour, a font, a size and a word by mouse and by keyboard, only the value's text differs, a wrong value stays until a choice, a viewer changes nothing (depends on T030, T031).

**Checkpoint**: the YAML editor is complete and useful without the Design view, and still does everything it did before (FR-003, FR-003b).

---

## Phase 4: User Story 2 - Change the look with ordinary controls (Priority: P1)

**Goal**: the Design view, for members who know neither YAML nor setting names.

**Independent Test**: change a colour, a font, a size and an alignment with the controls only; the sample and an exported PDF show each change.

- [X] T034 [P] [US2] Store the view and the folding of equal values as browser-only choices in `apps/web/src/hooks/use-editor-preferences.ts`, with the values of data-model.md "Browser preferences" (research R10, FR-002).
- [X] T035 [US2] Build the row in `apps/web/src/components/theme-editor/design/setting-row.tsx`: origin icon with tooltip and spoken words, name, control, menu, and the messages of contracts/ui.md; under its name from 240 px, and nothing that makes the page scroll (FR-016a, FR-018) (depends on T016, T028).
- [X] T036 [US2] Build the help card in `apps/web/src/components/theme-editor/design/setting-help.tsx`: opens by resting on the name or pressing it, stays when pressed, and has description, accepted values, default and its origin, name in the file and documentation link; text from extensions is shown as text, and links are built only from the facts (FR-006) (depends on T035).
- [X] T037 [US2] Build the groups in `apps/web/src/components/theme-editor/design/setting-group.tsx`: common settings, "More settings" with small headings, folding, only open groups drawn (FR-007) (depends on T035).
- [X] T038 [US2] Build the Design view in `apps/web/src/components/theme-editor/design/design-view.tsx`: "In this theme" and "All settings", a theme that changes nothing yet, a file that cannot be read with "Show in YAML", unrecognised names with their lines, read-only (FR-007a, FR-017, FR-020) (depends on T037).
- [X] T039 [US2] Host both views in `apps/web/src/components/theme-editor/theme-editor.tsx`: Design first, then the last used; the CodeMirror view stays mounted; undo and redo in the header; the sample's message for a value that stops the PDF leads to the setting (FR-001, FR-002, FR-004) (depends on T034, T038).
- [X] T040 [US2] Make `apps/web/e2e/demo/site/themes.video.ts` and every existing e2e spec that types in a theme file choose the YAML view first (depends on T039).
- [X] T041 [US2] Prove the story in a browser, in `apps/web/e2e/`: colour, font, size and alignment by controls, seen in the sample and in an exported PDF; a viewer sees values and changes nothing (depends on T039).

**Checkpoint**: a member can change a theme without YAML.

---

## Phase 5: User Story 3 - Move between Design and YAML without losing anything (Priority: P1)

**Goal**: both views are safe to use on a shared file at the same moment.

**Independent Test**: change one value of a commented file in Design; only that value differs, also while a second member edits in YAML.

- [X] T042 [US3] Connect the views: "Show in YAML" selects the line and "Show in Design" opens the right group and part and marks the row, in `apps/web/src/components/theme-editor/theme-editor.tsx` and `apps/web/src/components/theme-editor/theme-value-popup.tsx` (depends on T039).
- [X] T043 [US3] Keep a member's unsaved input when a colleague changes or resets the same setting, and never write a stale value, as contracts/ui.md says, in `apps/web/src/components/ui/draft-input.tsx`, `apps/web/src/components/theme-editor/controls/setting-control.tsx` and `apps/web/src/lib/theme-editing/plan-theme-edit.ts` (depends on T028).
- [X] T044 [US3] Follow a lost connection and withdrawn access in the Design view on the same terms as the YAML view, in `apps/web/src/components/theme-editor/design/design-view.tsx` (depends on T038).
- [X] T045 [US3] Prove the story in a browser with two members, in `apps/web/e2e/`: one in each view, both changes stay, each undo takes back only its own, and one colour drag is one undo step (SC-008) (depends on T042, T043).

**Checkpoint**: all P1 stories work.

---

## Phase 6: User Story 4 - See what this theme changes, and take it back (Priority: P2)

**Goal**: origin, reset, keeping or following a value, and choosing the parent theme.

**Independent Test**: a theme with three settings marks exactly those; a reset one leaves the file, and the sample shows the inherited value.

- [X] T046 [US4] Give the row's menu its entries and second lines in `apps/web/src/components/theme-editor/design/setting-menu.tsx`: "Always use … in this theme", "Use the value of …", "Reset to default (…)", naming the real source, with changes announced and a refused reset explained (contracts/ui.md, A setting's row; FR-019d, FR-019e) (depends on T021, T035).
- [X] T047 [US4] Build the folded list of values equal to the parent's in `apps/web/src/components/theme-editor/design/equal-values.tsx`, with their number, selection of several and "Let 3 follow" (FR-019e, FR-019f) (depends on T038, T046).
- [X] T048 [US4] Implement `previewThemeChange` in `apps/web/src/lib/theme-editing/parent-change.ts` (contracts/theme-source.md) (depends on T016, T021).
- [X] T049 [US4] Build "Based on" and its dialog in `apps/web/src/components/theme-editor/design/parent-theme.tsx`: bundled and project themes, a list of several parents, the values before and after, a missing or circular parent, a theme that extends nothing with the offer to build on the default theme, and the same confirmation when following would change the look (FR-019g, FR-019h); the button behind `extends` in the YAML view opens the same dialog (depends on T047, T048).
- [X] T050 [US4] Say what overrides a setting, in `apps/web/src/components/theme-editor/design/setting-row.tsx`, in the popup and as warnings in the YAML: more specific settings, a definition without effect, a project option, and sizes a parent already calculated (FR-020d, FR-020f, SC-004b) (depends on T035).
- [X] T051 [US4] Prove the story in a browser, in `apps/web/e2e/`: follow and keep while the parent changes in another tab, change the parent, a missing parent, and an old full copy (depends on T049).

**Checkpoint**: experiments are safe and parents are understandable.

---

## Phase 7: User Story 5 - Reach any setting (Priority: P2)

**Goal**: all ~670 settings can be found and changed, including those of each heading level.

**Independent Test**: every setting the YAML view offers can be found by group or search and changed in the Design view.

- [X] T052 [US5] Add the switch of parts in `apps/web/src/components/theme-editor/design/part-switch.tsx` for headings, tables, title page, header and footer with its pages, contents and admonitions: the same in both lists, the choice kept between them, a pencil on parts with changes, the first such part opened by default, and "This theme sets nothing here" (data-model.md: `SettingFact.part`, `SettingFact.side`; contracts/ui.md, Groups with parts; FR-007b) (depends on T037).
- [X] T053 [US5] Add "Compare levels" and the six heading sizes side by side in `apps/web/src/components/theme-editor/design/compare-parts.tsx`, in place in either list (depends on T052).
- [X] T054 [US5] Add search in `apps/web/src/components/theme-editor/design/setting-search.tsx`: every word must match name, group, part, description or setting name; results name their part; their number is announced; no match offers to clear (FR-009) (depends on T038).
- [X] T055 [US5] Show settings of enabled extensions with the extension they belong to, in `apps/web/src/components/theme-editor/design/setting-group.tsx` (data-model.md: `SettingFact.contributedBy`; FR-008) (depends on T038).
- [ ] T056 [P] [US5] Add `SearchSelect` in `apps/web/src/components/ui/search-select.tsx`: a button that opens a panel with a search field over a list in named parts, each option with a sample; arrow keys, Enter and Escape from the field, one scrollbar, and usable with hundreds of options. `Select` has no search field, parts or samples; say in `apps/web/src/components/AGENTS.md` when to use which (contracts/ui.md, Roles and other names; FR-008a) (depends on T027).
- [ ] T057 [US5] Show, add, rename and remove the names of a family, such as roles and custom admonitions, in `apps/web/src/components/theme-editor/design/setting-families.tsx`, with `remove name` and `rename name` in `apps/web/src/lib/theme-editing/plan-theme-edit.ts`: a searchable list with every name of the theme and its parents once, "Add role" at the group's heading, a name judged by `judgeName` while it is typed, nothing written before the first value is set, a repeated role block pointed out, how to use a role in a document, and the chosen role in one extra line of `apps/web/src/lib/pdf/theme-preview-sample.ts`, which stays the same without one (contracts/ui.md, Roles and other names; data-model.md `SettingFamily`, `ThemeEdit`; FR-000d, FR-008a) (depends on T018, T021, T038, T056).
- [ ] T058 [US5] Prove for the Design view in `apps/web/src/components/theme-editor/design/` that every setting the YAML view completes is drawn in a group, found by its name and has a working control (SC-002) (depends on T052, T054, T055, T057).
- [ ] T059 [US5] Prove the story in a browser, in `apps/web/e2e/`: level 2 colour through the switch, compare levels, search for "contents", a new role used in a document and seen in the sample, a role found among 30, renamed and undone, a narrow panel (depends on T053, T054, T057).

**Checkpoint**: nothing requires YAML any more.

---

## Phase 8: User Story 6 - Start a theme from a short file (Priority: P3)

**Goal**: a new theme contains only what the member changes.

**Independent Test**: an export with a new theme file looks like one without a theme; after one change the file has only that setting beside its opening lines.

- [ ] T060 [US6] Replace the seed in `apps/web/src/lib/pdf/theme-seed.ts` with two comment lines and `extends: default`, used by `apps/web/src/components/file-tree/file-tree-actions.tsx`; in `apps/web/src/lib/theme-editing/plan-theme-edit.ts`, the first change to an empty file also writes `extends: default`; existing files are not touched (research R13, FR-024, FR-025) (depends on T015, T020).
- [ ] T061 [US6] Add a new theme file and themes with parents, one of which declares a project font, to the parity suite in `apps/web/e2e/pdf-parity/` and the engine suite of `packages/asciidoc-pdf/` (SC-007) (depends on T060).

**Checkpoint**: all stories work.

---

## Phase 9: Polish & Cross-Cutting Concerns

- [ ] T062 Check keyboard, spoken names, announcements and contrast of both views in light and dark, at 240 px and full width, in `apps/web/e2e/` (FR-026).
- [ ] T063 Measure in a browser that a control answers within 100 ms while the sample renders, and fix what does not; the check stands alone and runs in the timing group of `apps/web/playwright.config.ts` (SC-006).
- [ ] T064 [P] Update `apps/web/AGENTS.md` with the rules later work must know: one way to change a theme file, one judge of values and names, one reader of theme files, facts are generated and come from `@asciidocollab/shared/theme`.
- [ ] T065 [P] Update the theme text on the project website in `site/www/`, the demo project's chapter `apps/api/data/demo-project/chapters/05-exporting-and-themes.adoc` where it describes the editor, and the theme clip in `apps/web/e2e/demo/site/themes.video.ts` for the Design view; run the `no-ai-slop` skill on the text.
- [ ] T066 Walk through `specs/051-theme-design-view/quickstart.md` by hand, including two people and a real export, and ask the owner to have someone new to themes try the three changes of SC-001.
- [ ] T067 Check coverage of new code (at least 96% in lines, statements, branches and functions) and run `/code-review` and `/security-review`, fixing and repeating until `/code-review` returns zero findings and no security finding is open, covering the checks named in `security-review-plan.md` and `security-review-tasks.md` of `specs/051-theme-design-view/`.
- [ ] T068 Rebase on origin/main and run the full gate with e2e and the opt-in jobs, as the `quality-gate` skill describes.
- [ ] T069 Prepare the pull request with before and after screenshots of both views and a clip of a change; ask the owner before pushing.

---

## Dependencies & Execution Order

- **Setup → Foundational → stories.** Phase 2 blocks everything. Inside it: facts (T004–T012), then reading (T013–T019), then editing (T020–T023).
- **US1** needs only Phase 2.
- **US2** needs the controls of US1 (T028). **US3** needs US2.
- **US4** and **US5** need US2 and do not need each other.
- **US6** needs T015 and T020; its walkthrough is best after US2.
- **Polish** needs all stories.

```text
Setup ─▶ Facts ─▶ Reading ─▶ Editing ─┬▶ US1 ─▶ US2 ─┬▶ US3 ─┐
                                      │              ├▶ US4 ─┼▶ Polish
                                      │              └▶ US5 ─┤
                                      └▶ US6 ────────────────┘
```

## Parallel Opportunities

- **Setup**: T001, T002 and T003 together.
- **Foundational**: T022 at any time; T013 beside T006 and T007; T018 beside T016; T019 beside T020.
- **US1**: T024, T026, T027 and T029 together.
- **US2**: T034 beside T035; T036 and T037 together after T035.
- **US3**: T042, T043 and T044 together.
- **US4 and US5** can run side by side once US2 is done; T052, T054 and T056 touch different files.
- **Polish**: T064 and T065 together.

## Implementation Strategy

1. **Foundation first**: after Phase 2 today's editor is already better. Stop and check the facts against the engine.
2. **MVP**: US1. The YAML editor has its controls and could stand alone.
3. **Design view**: US2 and US3 together are the point where Design may open first.
4. **Then** US4, US5 and US6, and the finish. Everything ships in one pull request.
