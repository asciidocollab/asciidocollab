# Implementation Plan: Ignored Grammar Issues Survive Checker Upgrades

**Branch**: `052-durable-grammar-ignores` | **Date**: 2026-12-29 | **Spec**: [spec.md](./spec.md)

## Summary

Replace the stored engine blob with one row per ignored issue: rule, flagged words, context. The browser's grammar worker
matches these records against the engine's results. It uses the engine's own ignore only for the length of one check, so
overlapping issues still appear and nothing private to the engine is saved. Tests run the real engine inside Jest. With
these in place, `harper.js` goes from 2.7.0 to 3.2.0.

## Technical Context

**Language/Version**: TypeScript 6, Node 24

**Primary Dependencies**: harper.js 2.7.0 → 3.2.0, CodeMirror 6, Fastify, Prisma, zod; esbuild (already a dev dependency) for the engine tests

**Storage**: PostgreSQL; table `ignored_issues` replaces `ignored_lints`, folded into `0_init`

**Testing**: Jest per package, Testcontainers for the repository, `app.inject()` for routes, Playwright for the browser

**Target Platform**: Browser (engine in a Web Worker) and the Fastify API

**Project Type**: Web application in a pnpm monorepo

**Performance Goals**: No new goal. A passage without ignored issues costs one engine pass, as today

**Constraints**: Checking stays off the main thread; no document text leaves the installation

**Scale/Scope**: At most 5,000 records per user and project

## Constitution Check

*Checked before research and again after design: passes, no exceptions.*

| Principle | Result |
|---|---|
| II, III Tests first, in-memory fakes | Each deliverable starts with a failing test. The new port gets an in-memory fake with the same limit and duplicate rules |
| IV Reuse | Harper stays the engine and still decides which overlapping issue to show |
| VII Per-user data | Records belong to one user and never change shared content |
| IX Untrusted input | One zod schema limits every field at the API; the entity checks its own limits. The words are compared, never run or rendered |
| X No egress | The words go only to the project's own API, which already stores the document |
| XIII Non-blocking | Matching runs in the grammar worker |
| Architecture | Domain owns the entity, port and use cases. Matching stays in `apps/web`, the only place with results to match. `shared` holds contracts only |
| Security | Membership is checked in use cases, and queries filter by user and project. No rate limit: signed-in, cheap, and bounded by the record limit; the routes state this reason |

## Project Structure

### Documentation (this feature)

```text
specs/052-durable-grammar-ignores/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/api.md, contracts/engine.md
└── tasks.md
```

### Source Code (repository root)

```text
packages/db/prisma/                    schema.prisma, migrations/0_init/migration.sql
packages/domain/src/                   entities/ignored-issue.ts, value-objects/ids/ignored-issue-id.ts,
                                       ports/grammar/ignored-issue.repository.ts,
                                       use-cases/grammar/{list-ignored-issues,add-ignored-issue}.ts
packages/infrastructure/src/           persistence/grammar/prisma-ignored-issue.repository.ts
packages/shared/src/grammar/           grammar-config.ts, grammar.dto.ts
apps/api/src/                          routes/grammar/ignored-issues.ts, di/
apps/web/src/lib/codemirror/harper/    ignored-issue.ts (describe and match), local-engine.ts (HarperEngine over
                                       harper.js), harper-engine.ts, harper-worker-protocol.ts, harper-worker-client.ts,
                                       harper-linter-source.ts, included-file-lint.ts
apps/web/src/workers/harper.worker.ts  only message handling
apps/web/src/hooks/                    use-ignored-issues.ts, use-editor-mount.ts
apps/web/scripts/                      build-third-party-notices.mjs; third-party/embedded/harper-crates.txt
docs/architecture/packages.c4          port name
```

**Structure Decision**: Existing packages and folders only. Every `ignored-lint` file is replaced, not kept beside the new one.

## Delivery

One branch, two parts in order, each leaving the application working: first the records and engine tests on 2.7.0, then
the upgrade. The second part must not change the matching code. If it has to, the first part missed its goal.
