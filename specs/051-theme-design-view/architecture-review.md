# Architecture and consistency review before implementation

**Date**: 2026-12-27 · **Base**: origin/main `b292c7e4c` · **Reviewed**: all documents of this feature, against the constitutions, `AGENTS.md`, `apps/web/src/components/AGENTS.md` and the code the documents name · **Method**: reading, a production build of the web app, and the vendored renderer for the claims about it

**Open findings**: none. Eleven were found and closed in the documents.

| # | Finding | Severity | Closed by |
|---|---|---|---|
| 1 | The plan added a second reader of theme files beside `parse-theme.ts`, which already matches Ruby in about 3,100 lines. Two readers would disagree | High | One parse gives both results; T014, T016, research R4 |
| 2 | The facts would have been loaded by every page: 15 pages already load the theme code through the only entry point of `shared` | High | Second entry point `./theme`, before anything grows; T003, research R15 |
| 3 | Fonts and pictures named only by a parent theme are fetched neither for the sample nor for exports. Research R5 said exports were not affected | High | T018, T061, FR-019c, research R5 |
| 4 | Custom admonitions had the naming rule of roles. The renderer needs the opposite: underscores work, hyphens do not | High | One rule for each family in `judgeName`; T010, T057, research R14 |
| 5 | The edit planner was to refuse names used by a parent, but was never given them | Medium | `takenNames` in contracts/theme-source.md; T020 |
| 6 | "Every other setting keeps its definition" forbade a rename. A rename to a name with a hyphen breaks calculated values without a message | Medium | Guarantees 2 and 5; T057 |
| 7 | CI would not have run the check of the generated facts when the new script or documentation file changes | Medium | T005 |
| 8 | Files that use the replaced code were not in any task: `use-theme-settings.ts`, `extension-theme-keys.ts`, `theme-descriptor-types.ts`, `resolve-appearance.ts` | Medium | T004, T009, T013 |
| 9 | The list of roles needs a component that does not exist, and typed numbers contradict a UI rule | Medium | `SearchSelect`, T056; the rules change with the components, T026 and T056 |
| 10 | The specification said the sample does not change, but the design shows the chosen role in it | Low | Assumptions of spec.md; T057 |
| 11 | Two scenarios with the same number, and an order of work that let US6 start before editing exists | Low | spec.md, tasks.md |

**Boundaries**: no new app, package, port, adapter, container or CI job. `shared` stays browser-safe and imports nothing new. Editing stays in the web app, because nothing else edits themes. `docs/architecture` does not change.

**Coverage**: every requirement and success criterion has a task, and no task depends on a later one.
