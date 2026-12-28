# Implementation Plan: Easier PDF Theme Editing

**Branch**: `051-theme-design-view` | **Date**: 2026-12-27 | **Spec**: [spec.md](./spec.md)

## Summary

Members change a PDF theme with colour pickers, lists and steppers, in the YAML editor and in a new Design view. It rests on three foundations: correct facts about every setting, a reader that follows parent themes the way the renderer does, and a function that changes one value and nothing else in the file. Both views send their changes through the existing CodeMirror document, so collaboration, undo, saving and the PDF sample need no second mechanism.

It is **one delivery: one branch and one pull request**. Inside it, work is ordered in phases that each leave the application working. **The owner approved the mockup on 2026-12-27**, so implementation may start.

## Technical Context

**Language/Version**: TypeScript 6; Ruby only inside the existing wasm engine and in tests

**Primary Dependencies**: React and Next.js 16, CodeMirror 6, Yjs, `yaml`, Radix through `components/ui`. No new runtime dependency.

**Storage**: The theme file, as today. Two browser preferences. No database, API or collaboration-server change.

**Testing**: Jest (Node and jsdom), engine tests on the wasm renderer, the PDF parity suite, Playwright

**Target Platform**: The browsers the web app supports

**Project Type**: Web application in a pnpm monorepo

**Performance Goals**: A control responds within 100 ms while the sample renders. Reading a theme and its chain, about 700 facts and a 300-line file, takes under 16 ms after an edit; this is a design goal, not a test.

**Constraints**: Works offline from any server beyond today's. No text outside the changed value may differ. 96% coverage on new code.

**Scale/Scope**: About 670 fixed settings and 5 open families, 18 groups, 2 views, chains of up to 32 files

## Constitution Check

*Checked before research and again after design. No violations.*

| Principle | How the plan meets it |
|---|---|
| I Clean Code | One place judges values, one plans edits, one applies them |
| II, III TDD, fakes | Each task runs through `/tdd`. No new repository port |
| IV Reuse | Documentation tables, bundled themes, the `yaml` parser and the existing cascade are reused; the source and version of generated files are recorded |
| V, VI Tokens, isolation | Controls use `components/ui` and tokens. Colours from a theme appear only in swatches |
| VII Preferences | View choice stays in the browser and never alters the file |
| VIII Pipeline integrity | Sanitising and scroll sync are not touched. The print-style preview gains parent themes and passes through the same sanitiser |
| IX Untrusted input | A theme is untrusted: parents resolve only inside the project, through the web app's one path check, which the chain loader receives as an input. A whole chain shares one limit on size and one on expansion, and has a limit on length. Font files are read only in the browser, by the existing bounds-checked reader. Swatches take a parsed colour, never raw text. Everything written into the file is encoded as a YAML value |
| X Client-side | Everything runs in the browser. The documentation download is a developer's command, never part of the product or a build |
| XI, XV Fidelity | Facts and inherited values are compared with the engine. A new theme file and themes with parents join the parity suite |
| XII Determinism | Generated files are byte-stable and checked in the gate |
| XIII Responsiveness | The sample keeps rendering in its worker. Settings outside the open groups are not drawn |
| XIV Sandbox-safe | No new runtime dependency |

**Architecture**: facts and theme reading stay in `packages/shared`, which already owns them and must stay browser-safe. They move to a second entry point, `@asciidocollab/shared/theme`, so that pages without a theme do not load them. The existing parser and cascade are extended, so there is still one reader of theme files; editing is only used by the web app and lives there. `apps/web` still never imports `domain`. No app, package, port, adapter, container or CI job is added, so the architecture model does not change.

**Security**: no endpoint and no permission is added. Write access stays enforced by the collaboration server; the check in the browser only avoids misleading the member.

## Project Structure

### Documentation (this feature)

```text
specs/051-theme-design-view/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── setting-facts.md
│   ├── theme-source.md
│   └── ui.md
└── tasks.md             # written by /speckit-tasks
```

### Source Code (repository root)

```text
packages/shared/
├── package.json                           # second entry point, ./theme
├── scripts/
│   ├── generate-theme-docs.mjs            # new: official tables → data/theme-docs.json
│   ├── data/theme-docs.json               # new, committed; not shipped to the browser
│   └── generate-theme-facts.mjs           # replaces generate-theme-descriptors.mjs
├── src/theme.ts                           # new: what ./theme exports
├── src/render-config/
│   ├── setting-fact.ts                    # replaces theme-descriptor-types.ts
│   ├── theme-facts.generated.ts           # replaces theme-descriptors.generated.ts
│   ├── theme-fact-corrections.ts          # new
│   ├── theme-descriptions.ts              # kept; gains the missing descriptions
│   ├── theme-labels.ts                    # new: names, groups, common settings
│   ├── theme-catalogue.ts                 # lookup
│   ├── judge-theme-value.ts               # new
│   └── bundled-themes.generated.ts        # replaces default-theme.generated.ts
└── src/print-appearance/
    ├── theme-chain.ts                     # new
    ├── theme-source.ts                    # new, on the parse of parse-theme.ts
    └── effective-settings.ts              # new

packages/asciidoc-pdf/tests/integration/   # facts and chains against the engine

apps/web/src/
├── lib/theme-editing/                     # new: plan-theme-edit, apply-theme-edit, project-fonts, parent-change
├── lib/codemirror/theme/                  # value buttons and popup; warnings use judgeValue
├── lib/pdf/                               # theme-seed.ts short file; collect-referenced-assets.ts and auxiliary-text-cache.ts follow parents; theme-preview-sample.ts role line
├── lib/print-preview/                     # parents in the print-style preview
├── components/ui/                         # colour-area.tsx and colour-field.tsx new; anchored-panel.tsx opens upwards too; search-select.tsx new; stepper.tsx gains StepperInput
├── components/theme-editor/
│   ├── theme-editor.tsx                   # keeps the document; hosts both views
│   ├── use-theme-document.ts              # new: mounting taken out of theme-editor.tsx
│   ├── use-theme-preview.ts               # parents in the sample
│   ├── controls/                          # new: one per value form, used by both views
│   └── design/                            # new: view, groups, rows, search, parent choice
└── hooks/use-editor-preferences.ts        # two browser-only choices

apps/web/e2e/                              # Design, YAML controls, two members, parity fixtures
```

**Structure Decision**: The web app and `packages/shared` as they are. `theme-editor.tsx` is already 450 lines and mixes mounting with layout, so mounting moves out before the second view is added.

## Phases inside the one delivery

| Phase | Result | Covers |
|---|---|---|
| 0. Mockup | A clickable mockup of both views, **approved by the owner**; `contracts/ui.md` updated to match | Done. Gate for all later phases |
| 1. Facts | Correct completion, hover and warnings in today's editor | FR-000a–g, FR-016a–c |
| 2. Reading and editing | Chain, effective values, edit planner; sample and print-style preview follow parents | FR-012–015, FR-019–019c, FR-020a–f |
| 3. YAML controls | Controls beside values, project fonts | Story 1, FR-003a–b, FR-005, FR-010–011b |
| 4. Design view | Groups and their parts, compare, help card, defined and all, search, switching, undo | Stories 2, 3 and 5 |
| 5. Origin and parents | Origin, reset, keep or follow, folding, choosing a parent | Story 4, FR-019d–h |
| 6. New files and finish | Short new file, accessibility, e2e, screenshots, website clip, full gate and reviews | Story 6 |

Phase 0 showed: a new theme, a theme with a few defined settings, all settings, search, a wrong value, a calculated value, a value equal to the parent's, choosing a parent, a missing parent, the read-only state, a narrow panel, dark mode, and the popup in the YAML view. It was throwaway and is not merged.

Phase 2 depends on 1, 3 on 2, and 4 on 3. Phases 5 and 6 depend on 4.

## Risks

| Risk | Answer |
|---|---|
| About 670 plain names and groups are a lot to write well | Names and descriptions are composed from a small vocabulary (group, part, property) with exceptions by hand; a test finds duplicates, and the owner reviews the list |
| The single pull request is large | Commits follow the phases, so it can be reviewed phase by phase |
| Every page gets heavier with the facts | The second entry point comes first, and a check fails when the main one reaches the facts again |
| The engine test becomes slow | Its time is measured first; settings are batched, never dropped |
| Existing themes get new warnings | Every new warning is tested against the renderer; all themes in the repository must stay free of false ones |
| Opening in Design breaks tools that expect the YAML editor | `apps/web/e2e/demo/site/themes.video.ts` and existing e2e specs select the YAML view first |
| A parent whose name does not end in `-theme.yml` is not loaded today, and the export then drops the whole theme | The auxiliary text cache follows the chain and fetches the files it names; exports wait for them (research R5, T018) |
| Another branch works on issue #102 (theme missing in an early export) | Not part of this feature. Both use the auxiliary text cache, so rebase before touching it |

## Complexity Tracking

No violations to justify.
