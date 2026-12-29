---

description: "Task list for ignored grammar issues that survive checker upgrades"
---

# Tasks: Ignored Grammar Issues Survive Checker Upgrades

**Input**: Design documents from `/specs/052-durable-grammar-ignores/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, security-review-plan.md

**Implementation**: Every task MUST be executed via the `/tdd` skill (see Constitution §Implementation
Discipline). Tasks describe WHAT to implement; the skill owns the red-green-refactor cycle. DO NOT split
a deliverable into separate "write test" and "write implementation" tasks — one deliverable = one task.

**Coverage**: at least 96% of new and changed code, in lines, statements, branches and functions.

## Format: `[ID] [P?] [Story] Description`

Requirement numbers stay in this folder and never enter code, comments or test names.

## Phase 1: Setup

- [ ] T001 Add a Jest helper that loads the real harper.js with its WebAssembly file, as in research R6, in `apps/web/tests/helpers/real-harper.ts`.

## Phase 2: Foundational

**Purpose**: the engine code runs the same in the worker and in tests.

- [ ] T002 Move the engine code of `apps/web/src/workers/harper.worker.ts` into `apps/web/src/lib/codemirror/harper/local-engine.ts`, which receives the harper.js module; the worker keeps only message handling. Prove it on the real engine in `apps/web/tests/lib/codemirror/harper/local-engine.test.ts` with every behaviour in `contracts/engine.md` that exists today.

## Phase 3: User Story 1 - An ignored issue stays ignored (P1)

**Goal**: an ignored issue is saved as our own record and stays hidden.

**Independent test**: ignore an issue, reload, and it is still hidden; another member still sees it.

- [ ] T004 [US1] Describe an issue as a record and compare the two, in `apps/web/src/lib/codemirror/harper/ignored-issue.ts`: context words, white space, long text, whole characters, and rules the engine no longer has (research R3; `data-model.md` `IgnoredIssue.text`, `IgnoredIssue.before`, `IgnoredIssue.after`).
- [ ] T005 [US1] Make `lint(segmentText, ignored)` in `apps/web/src/lib/codemirror/harper/local-engine.ts` hide matching issues and show those they covered (research R2), and remove `ignore`, `importIgnoredLints` and `exportIgnoredLints` from `harper-engine.ts`, `harper-worker-protocol.ts`, `harper-engine-proxy.ts` and `harper-worker-client.ts`. The client's cache follows `contracts/engine.md`.
- [ ] T006 [P] [US1] Replace `IgnoredLint` in `packages/domain/src` with the `IgnoredIssue` entity, its id, `IgnoredIssueRepository`, and `ListIgnoredIssuesUseCase` and `AddIgnoredIssueUseCase`, with an in-memory fake in `packages/domain/tests/ports/grammar/in-memory-ignored-issue.repository.ts` (`data-model.md` `IgnoredIssue.rule`, `IgnoredIssue.text`, `IgnoredIssue.before`, `IgnoredIssue.after`).
- [ ] T007 [US1] Replace the table in `packages/db/prisma/schema.prisma` and fold the SQL into `packages/db/prisma/migrations/0_init/migration.sql`; add `packages/infrastructure/src/persistence/grammar/prisma-ignored-issue.repository.ts` with the duplicate and limit rules (`data-model.md` `IgnoredIssue.contentKey`), tested on a real database, also with two saves at once.
- [ ] T008 [P] [US1] Replace the blob schema and DTO in `packages/shared/src/grammar/grammar-config.ts` and `grammar.dto.ts` with the record's, refusing U+0000 and text that is not well formed (`data-model.md` `IgnoredIssue.rule`, `IgnoredIssue.text`, `IgnoredIssue.before`, `IgnoredIssue.after`).
- [ ] T009 [US1] Add `apps/api/src/routes/grammar/ignored-issues.ts` as in `contracts/api.md`, wire it in `apps/api/src/di/`, remove the old routes, and extend `apps/api/tests/routes/projects/clone-exclusions.test.ts` and `apps/api/tests/routes/grammar/`.
- [ ] T010 [US1] Load the project's records in `apps/web/src/hooks/use-ignored-issues.ts` through `apps/web/src/lib/api/grammar.ts`, and pass each file's records to its check in `use-editor-mount.ts`, `harper-linter-source.ts` and `included-file-lint.ts`. A failed load still shows every issue.

## Phase 4: User Story 2 - A changed passage is checked afresh (P1)

**Independent test**: text added above keeps an issue hidden; a changed neighbouring word shows it again.

- [ ] T011 [US2] Prove on the real engine, in `apps/web/tests/lib/codemirror/harper/local-engine.test.ts`, that edits elsewhere and changed line breaks keep an issue hidden, and that a changed flagged or neighbouring word shows it.

## Phase 5: User Story 3 - Ignoring in two open tabs keeps both (P2)

**Independent test**: ignore a different issue in each of two tabs and reload; both are hidden.

- [ ] T012 [US3] Hide an issue at once when it is ignored, and on a failed save show it again with a message above the text, in `apps/web/src/hooks/use-ignored-issues.ts` and `apps/web/src/components/editor/asciidoc-editor.tsx`. The message does not depend on the Writing panel, which can be closed.
- [ ] T013 [US3] Browser test in `apps/web/e2e/grammar-ignored-issues.spec.ts`: ignore and reload; two tabs; a second member; a refused save. Follow `apps/web/e2e/AGENTS.md`.

## Phase 6: User Story 4 - The checker is current and safe to upgrade (P2)

**Independent test**: the same tests pass on the new version, and fail when a rule the product names is missing.

- [ ] T014 [US4] Export the rule names the product treats specially from `apps/web/src/lib/codemirror/harper/lint-to-diagnostic.ts` as one list, and check in `local-engine.test.ts` that the engine has each.
- [ ] T003 [US4] Save as `apps/web/tests/fixtures/harper-2.7.0-issues.json` what version 2.7.0 reports for the sample passages, as records with rule, text, before and after, made by the functions of T004. Do this before T016.
- [ ] T015 [US4] Prove with `harper-2.7.0-issues.json` that saved records hide their issues on the installed engine, in `local-engine.test.ts`.
- [ ] T016 [US4] Upgrade `harper.js` to 3.2.0 in `apps/web/package.json` and `pnpm-lock.yaml`, regenerate `apps/web/third-party/embedded/harper-crates.txt` from the tag `v3.2.0`, and update `apps/web/scripts/build-third-party-notices.mjs`. No change to `ignored-issue.ts` or `local-engine.ts`.

## Phase 7: Polish

- [ ] T017 [P] Update the port name in `docs/architecture/packages.c4`, following the rules in `docs/architecture/README.md`, and `CHANGELOG.md`.
- [ ] T018 Run the steps in `quickstart.md`, the suites of every package touched, and the full gate with e2e and the opt-in jobs.
- [ ] T019 Run `/code-review` and `/security-review` until nothing relevant is left.

## Dependencies

- T001 → T002 → T005. T004 → T003, T005. T003, T014 and T015 → T016.
- T006 → T007 → T009. T008 → T009 → T010. T005 → T010 → T012 → T013.
- T006, T008 and T004 can run side by side.

## Delivery

The first usable result is the end of phase 3. Phases 1 to 5 run on 2.7.0; only then comes the upgrade.
