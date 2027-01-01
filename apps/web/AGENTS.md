<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Web app notes

Loaded when an agent reads files under `apps/web/`. The collaboration server side is in
`apps/collab/AGENTS.md`; e2e-spec rules are in `apps/web/e2e/AGENTS.md`.

## Editor: one way to save

On opening a file the editor calls `GET /projects/:projectId/files/:fileNodeId/collab` (→ `{ yjsStateId, role }`, or 404
for binary assets). The result selects one of two paths:

- **Collab mode** (text document): binds CodeMirror to a shared `Y.Text` over Hocuspocus (`use-collab-document` owns the
  provider+Y.Doc), mounts an **empty** doc populated by sync. The collaboration server owns
  persistence (write-back + room-teardown flush). Observers get a read-only editor; if the WS never syncs within the
  timeout, the editor opens **offline read-only** seeded from `GET /content`. Per-user undo is a Yjs `UndoManager` (
  native CM history is dropped on this path).
- **Unsent text is never dropped.** Sessions live in a registry outside React (`src/lib/collab/document-sessions.ts`),
  one per document. Closing a file or leaving the project keeps its session until the server has acknowledged everything,
  and reopening returns to the same `Y.Doc`. A refused session shows the text read-only and retries by itself. A session
  whose file or project was deleted ends for good, at once when the server says so: its text can only be copied. The page says once, above the editor,
  that the project is gone (`projectDeleted` in `use-managed-collab`). No document text goes into browser storage.
- **No shared document** (a text file without one, or no session): the text comes from `GET /content` and is read-only.
  The editor never writes through `PUT /content`; only creating a theme file does, with its first text.
- **A file can get another document.** An upgrade rebuilds the demo project with new `yjsStateId`s, since a page that is
  still open would merge its old text into a document of the same id. `use-replaced-document` then opens the file again.
- **Any text file is a document**, not only AsciiDoc (the server's rule is in `apps/git-worker/AGENTS.md`, *What a file
  is*). A non-AsciiDoc one opens in the same editor without the AsciiDoc language and features
  (`asciidocEditing: false`), highlighted by `lib/codemirror/file-language.ts` or as plain text; spelling, grammar and
  the word count apply only to prose (`lib/editor/prose-file.ts`). It has no preview panel.

---

**Forms that wait for the server** keep a plain busy state and end it in the `finally` of the handler that sets the
answer, so the answer and the free button appear together (`tests/helpers/shown-together.ts` tests this). Never wait for
a request in `startTransition(async () => …)`: React ends all async transitions of the page together, so one request
without an answer holds back the answers of every other form. Only `router.push` goes in a transition, which keeps the
button busy until the next page is there.

**HTML preview:** Asciidoctor.js runs in a dedicated Web Worker (`apps/web/src/workers/asciidoc-render.worker.ts`) and
auto-renders on a debounce (`PREVIEW_DEBOUNCE_MS`, 500 ms) so typing never blocks the editor thread — there is no
manual Refresh button. The worker post-processes Asciidoctor's HTML with highlight.js (`highlightCodeBlocks`) to add
`.hljs-*` token spans to fenced source blocks; the result is sanitized by DOMPurify on the main thread before injection.
Preview styling (`styles/asciidoc-preview.css`) is driven by the app's `--*` design tokens, so it follows light/dark
theme automatically — never hard-code preview colors.

**The preview is the page of the HTML export, in a frame** (`components/preview/document-frame.tsx`,
`lib/preview/preview-page.ts`). Its stylesheet is the generated one: run `node scripts/build-html-export-css.mjs` after a
change to a preview stylesheet or a token. Nothing of a document goes into the app's own page, and nothing goes into the
frame before its content policy is there. Nodes of the frame belong to another window, so `instanceof Element` is false
for them: ask `lib/dom-realm.ts`. In Playwright, reach them with `e2e/helpers/preview.ts`.

**PDF theme editor** (`components/theme-editor`, `lib/theme-editing`): the Design view and the YAML view show one file, and
the file is the only record.

- **One way to change it:** every control makes a `ThemeEdit` and gives it to `applyThemeEdit`, which plans the smallest
  change of the text and puts it in the CodeMirror view. That view stays mounted under both views, so undo, comments and
  a colleague's edits keep working. Never write a theme's text in another way.
- **One judge:** `judgeValue` and `judgeName` decide what the renderer accepts. A wrong value is shown as written and
  marked, never corrected.
- **One reader:** `readThemeSource` reads a file, `projectThemeChain` the themes it extends, `effectiveSettings` what
  comes of them. Do not parse theme YAML anywhere else.
- **Facts are generated:** the kinds, choices and defaults of all settings come from the renderer through
  `packages/shared/scripts/generate-theme-facts.mjs`. Correct one in `theme-fact-corrections.ts` and run the script.
  Import them from `@asciidocollab/shared/theme`, not from `@asciidocollab/shared`, which would put them in every page.
- **A press must not redraw every row.** There are hundreds. `useShownTheme` keeps the setting objects that did not
  change, and the parts of a row are memoised on them. Give a row stable functions, and take what it needs only when
  something opens from `currentSettings()`. `e2e/theme-control-speed.spec.ts` fails when this breaks.

**Cross-file editor intelligence:** A project can designate a **main file** (
`PUT /projects/:id/main-file`, `SetProjectMainFileUseCase`, editor/owner only) — the root of the include tree that
scopes cross-file resolution. The web `useProjectSymbolIndex` hook walks the cycle-guarded include graph (fetching each
reachable file once, capped concurrency) to build a project symbol index that powers: cross-file
diagnostics, xref go-to-definition + hover, **Go to Symbol** (Ctrl/Cmd+Shift+O), and the assembled include preview (
rendered only while the open file *is* the main file). The AsciiDoc structural rules (what each line is, titles, ids,
attributes, includes, conditional regions) live in `@asciidocollab/asciidoc-core`, which the web
imports directly so the editor and the server apply identical rules. The Constitution-IX sandbox path resolver is
**domain-owned** (`resolveSandboxedPath` in `packages/domain/src/value-objects/files/sandboxed-path.ts`); since the web
never imports `@asciidocollab/domain`, it keeps a non-authoritative copy in `apps/web/src/lib/asciidoc/sandbox-path.ts`
for the per-keystroke preview. Keep the two in sync. **Refactoring** (Ctrl/Cmd+Shift+R, the "Refactor" header button →
`EditorSymbolRefactor`): find-usages (`GET /projects/:id/symbol-usages`, `FindReferencesUseCase`) and project-wide
rename of an id/anchor/attribute (`POST /projects/:id/symbol-rename`, `RenameSymbolUseCase`, editor/owner). An
attribute rename is judged by its page and PDF first (`rename-check.ts`): it is refused, answered with a `question` to
send again as `confirmed`, or done. Rename and
file move/rename/delete rewrite `include::`/`image::`/`xref:` references across **all** project files server-side (
best-effort). For any referencing file that is a collaborative document (has a `yjsStateId`) the rewrite is applied
through the **Yjs source of truth** — the API calls the collab server's internal `POST /internal/collab/apply-edits`,
which uses `hocuspocus.openDirectConnection().transact()` so the change shows up live for anyone editing and is **not**
clobbered by the next write-back; files with no collab document fall back to a direct file-store write. The chain is the
domain port `CollaborativeContentEditor` → infra `HttpCollaborativeContentEditor` → collab `internal-edit-server.ts`.
Both refactoring endpoints share the `project.refactoring` rate limit.

**File-tree open-file presence:** Each project has one Yjs awareness presence room. The web hook
`use-project-presence.ts` publishes `{ user, openFileNodeId }` and reads peers; `open-by-others-marker.tsx` renders an
avatar cluster + accessible label on `file-tree-node` rows for files other users have open. Self and the user's own
multi-tab connections are excluded, peers are deduped per file, and markers clear on disconnect. The new domain use case
`AuthorizeProjectPresence` (project membership) backs the presence auth endpoint.

**File-tree drag-and-drop (move):** Dragging a node onto a folder moves it (`MoveFileUseCase`); handlers live in
`file-tree.tsx` (`handleTreeDragStart`) and `file-tree-node.tsx`. Two non-obvious cross-browser HTML5-DnD requirements —
both bugs present as "drop does nothing": (1) guard the dragstart target with `instanceof Element`, **not**
`HTMLElement` — browsers fire `dragstart` on the row's `<svg>` icon when grabbed there (WebKit always), and `SVGElement`
is not an `HTMLElement`, so an `HTMLElement`-only guard silently skips `setData`; (2) set `effectAllowed`/`dropEffect`
to `'move'` and give folders an `onDragEnter` that `preventDefault()`s, or Firefox/Safari resolve `dropEffect` to `none`
and discard the drop. Note: Playwright (and synthetic event tests) paper over (2), so an e2e move test can pass while
real users see nothing — cover the icon-grab case explicitly.

**What the page knows of the files** (`useProjectSymbolIndex`): `lib/codemirror/fetched.ts` holds the texts and the file
tree. An old text stays until the new one is here, a load ends after 20 seconds, and what failed is asked for again after
30, or as soon as a notice names it, the stream is back or somebody waits (an export, `refresh()`). Six
load at once; one that has taken 10 seconds makes room for another, up to twelve in all. When a load runs out of time and
no other was answered meanwhile, the server is silent and the rest of that round fails with it. After a 401 (`Access`)
one request goes out as a trial, by itself every 30 seconds while the page is visible: the event stream outlives the
session, so nothing else tells that somebody has signed in again. A 403 or 404 counts for that file or the tree alone.
Both waits return what could not be read. Mark things with `changed`/`allChanged`; never drop them. The last text of an
editor goes in with `put` when another file is opened: it is newer than what the server has. It is read again only when a
notice came that nothing the editor had shown accounts for. `lib/codemirror/index-runs.ts` decides when the index is made, one run at a time; whoever needs the present state
awaits `fresh()`. A lost stream (`reconnect`, which comes with each failed try) only marks everything as old; the texts
are read once it is back (`sse-connected`). So are all that
were read before it opened for the first time; no load waits for the opening, as the preview shows what the first ones bring.

**SSE real-time file tree:** The API broadcasts `FileTreeEventDto` over a per-project in-memory `EventTarget` bus (
`FileTreeEventBus` plugin). The frontend connects via a `SharedWorker` that holds one `EventSource` per project and fans
events to all tabs. `applyEvent()` handles `created/deleted/renamed/moved` events locally; `onUpdate` (called after any
mutation) triggers `fetchTree()` as a reliable fallback. `applyEvent` is idempotent for `created` events to prevent
duplicates when refetch beats SSE delivery. The browser never opens again a stream the server refused, so the worker
does, after 30 seconds and then up to 5 minutes. It asks first whether one still has access, and stops after 401, 403 or
404 until another tab subscribes.


**What a line is, only the reader of `asciidoc-core` says.** Colors, folds, the dimming of left-out lines, both outlines,
completion, links and warnings never look for titles or anchors in the text themselves. They take them from
`BookReadings` (`lib/codemirror/book-readings.ts`): a file is read as the whole book shows it, the open one with its
present text (`documentReading(state)`). A line that a condition leaves out is judged by the reading in which it is
shown. A level can be greater than 5. All of it is read in steps (`lib/steps.ts`), which `workOn` runs with pauses, so a
long book never blocks typing; until the first reading is done, the editor shows the file by itself.
`placeOf` (`lib/asciidoc/render-start-attributes.ts`) gives the preview of a chapter what holds where it is included.

**Comparison with Asciidoctor** (`tests/asciidoctor-comparison`): whatever reads the structure of AsciiDoc, here or in
`packages/asciidoc-core`, is compared with the installed Asciidoctor on invented documents. The short run is part of the
suite, and the block reader in `packages/asciidoc-core/src/reader` gets all of its documents right: titles, anchors,
links, attributes, what conditions leave out, what stands for each attribute reference, where images are looked for, and
the warnings of blocks that are never closed. A change to the reader, or an upgrade of Asciidoctor, also gets a long run
by hand, whose options `run.mjs` explains. What Asciidoctor
keeps to itself, such as the lines its conditions leave out, is learned through calls `asciidoctor-watch.mjs` puts into
its source, which an upgrade can move:
`pnpm --filter @asciidocollab/web tool:compare-asciidoctor --kind=regions --seed=7 --seconds=60 --before=origin/main`.
It prints every document that was right before and is wrong now. `tool:compare-kept` checks the readings that are kept
while a document is edited (`DocumentReadings`) against fresh ones; run it after a change to how the reader goes on.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
