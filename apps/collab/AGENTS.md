# Collaboration server (`apps/collab`)

Loaded when an agent reads files under `apps/collab/`. The web side of the editor (collab vs legacy
mode) is in `apps/web/AGENTS.md`.

**Collaboration (Hocuspocus 4):** `apps/collab` runs Hocuspocus v4 as a standalone native-ESM process. There are two
room types, distinguished by name (the convention lives in `@asciidocollab/shared`: `presenceRoomName`/
`isPresenceRoom`):

- **Document rooms** — name `<projectId>/<yjsStateId>`. On WS connect the auth-hook calls
  `GET /internal/collab/auth/document` on the Fastify API to verify ≥`viewer` access and resolve the connection role (
  `editor`/`observer`, via `connectionConfig.readOnly`). Yjs state is persisted to the filesystem as `.yjs` binary
  files (`apps/collab/src/extensions/persistence.ts`, plain `import * as Y from 'yjs'`).
- **Presence rooms** — name `presence/<projectId>`. Authorized via `GET /internal/collab/auth/presence` (project
  membership only). These carry awareness only: no document session, no persistence, exempt from the per-document
  connection caps, and forced read-only at the WS layer so no content can be written.

Besides the collab→API auth calls above, the API→collab direction has one internal endpoint: *
*`POST /internal/collab/apply-edits`** (`apps/collab/src/internal-edit-server.ts`, a small loopback HTTP server separate
from the WS port). The API calls it (via infra `HttpCollaborativeContentEditor`) so a file rename/move can rewrite
cross-file references inside *live* documents through the Yjs source of truth (
`hocuspocus.openDirectConnection().transact()`), instead of writing the file store under an open room and being
clobbered on write-back. The edits are places in one exact text, named by its `baseVersion`: a document that moved on
is left alone and answers with its present text, which the domain scans again (`rewrite-file.ts`). After a few rounds
the edits bring that text along (`baseText`) and are moved by what was typed since. Never change a document by
searching it for a text: the same characters may stand in a code sample. Default is loopback HTTP; harden with
`ASCIIDOCOLLAB_COLLAB_INTERNAL_EDIT_SECRET` and/or mTLS (
`*_INTERNAL_EDIT_TLS_*` on collab, `*_EDIT_TLS_*` on the API) when collab runs off-host. `apps/collab` is native ESM, so
its Jest specs cannot use `jest.mock`/`require` — use `jest.unstable_mockModule` + dynamic `import` (the `jest` global
is provided by `apps/collab/tests/jest-setup.ts`); collab unit tests run in Job 2 (`scripts/ci/unit.sh`).

**Agents' live side:** versions and the revision journal are domain rules (`packages/domain/src/use-cases/live/`)
behind ports; collab only translates. `extensions/revision-recorder.ts` journals every change of a loaded room with
its author, read off the transaction origin: a WebSocket connection's `userId`, or the attribution a
`YjsLiveDocumentGateway` write carries in its direct connection's context. A change with no author (a reference
rewrite, a git landing) drops the document's journal, so agents re-read instead of carrying edits over a change the
journal does not hold; give a new server-side writer an attribution if agents should keep their versions across it.
An anchor of an edit names lines or text; a section has become lines before it gets here, so collab reads no
outline. A gateway read of a dormant room decodes its saved state without loading the room. Agent endpoints serve the
`\n`-only `Y.Text`, never the file's line endings, because versions and edits are in its coordinates.

**Many texts at once:** `POST /internal/collab/read-texts` (`src/read-texts.ts`) tells the API which texts are still the
ones it has, by their tokens, and sends only the others. The token of an open room is a random id and a count
(`src/text-token.ts`). **A key adds 1 to it and nothing else:** never read, hash or copy a text for each key. A room that
is not open is not opened: its token is made of the stamps of its state and its file, and its text of both with the
same take-in as a load (`takeInAsOnLoad`), so a rule added to one belongs in the other. A stamp younger than two seconds
names no text, since two writes can share one. Between two texts others run, as this is the process everybody types in.
The answer may leave documents out, for its size or because a file has moved meanwhile or a rename still holds it; the
client asks for them again, after a pause when an answer was empty.

**Notices of changes:** `extensions/change-notifier.ts` tells the API of a change once typing pauses, and after two
seconds at the latest when it never does. A notice says that there is something new, not what; nothing may take a text
for the present one because no notice came.

**Sessions and git:** while git holds the write lock a connection is refused with the shared reason
`git_operation_in_progress`; the web shows the saved text read-only and asks again by itself. Plain-text write-backs
wait until git is done, the Yjs state is still saved. Every such write is announced (`ProjectContentWrites`) before
the lock is looked up, because git waits for announced writes.

**A file saved while its room is closed:** the file is the document's text while its room is closed. The document's
`file` map keeps the SHA-256 of the bytes it last took from or wrote to its file, and of their `\n` text
(`src/file-digest.ts`). A load whose file holds other bytes takes the file in, in `afterLoadDocument`, as a change
nobody made (the revision recorder runs first, `priority` 1000, so the journal drops); a gateway read and
`read-content` of such a dormant state load the room or answer `null` instead of serving the stale state; and a
write-back that finds its file changed takes it in first, then writes both. Taking a file in (`src/file-take-in.ts`)
never drops a side: with the text both started from known, `carryOver`; with it lost, the lines of both, logged as an
error. Writes that waited for git and loads while git is at work are git's: its landing (`replaceDocumentContent`)
adopts the file it wrote. A REST save arrives as `apply-full-content` with `saved: true`: collab writes its file byte
for byte (`writeSaved`) once the document holds it, and the API writes nothing when collab cannot take it. A save
with a `baseVersion` (the domain's `textVersion` of the text the editor loaded) lands only while the live text is at
that version or already holds the save; otherwise it changes nothing and answers `{ changed: true, version }`. A digest
change made by a store uses `SAVED_BY_CALLER`, so it schedules no second store that would keep the room loaded.

**Renamed and moved files:** every read-and-write of a document's file goes through `writeInPlace` in `persistence.ts`,
which asks the database to keep the file where it is (`whileInPlace`) and only then learns its path. The document
remembers its file's bytes only once the database confirmed that: bytes left at an old path, remembered as the file's,
would make the older text at the new path look like a newer save. While the database does not answer, the file is
written where it was and once more later (`held`, as `'database'`). It is held too, not written, when a rename takes
longer than two seconds, since the API waits five for an answer that comes after the write, and when a file the document
knows is not there: a rename the database lost has its files put back within three seconds, so after five it is made
anew.

**Deleted files and projects:** the API deletes the records and takes away what is on disk. A deletion waits for a write
of the file or of the Yjs state that holds the node's row (`whileInPlace`), and removes what it wrote. It does not wait
for one the database lost hold of, or did not get to in time. Every write in `persistence.ts` therefore looks at the
records once it is made, and only such a write leaves something to remove later, which a restart forgets; send a new write through `writeUnlessGone`. When its
document is gone it counts as not made, and nothing is removed at once: 30 seconds later the records are read afresh and
only what that write left goes, if it is still unrecorded (`removeIfGone`; never a whole folder with its contents), because creating a file puts its bytes in place before its record,
and the demo project is rebuilt under the same ids. A removal that keeps failing is given up after a fixed number of
tries, with one error; waiting for git is no try. A removal is announced to git as a write is, but unlike a write it does not
go ahead when git's state can not be read. A lookup that fails counts as "still there". After deleting a project the API calls
`POST /internal/collab/close-project`, best-effort: `extensions/deleted-projects.ts` ends every session of its rooms
with the shared reason `project_deleted`. The demo rebuild does not, as its project comes back. After
deleting files the API and the git worker call `POST /internal/collab/close-deleted-documents` the same way:
`extensions/deleted-documents.ts` looks up itself which rooms of the project have no document any more, and ends their
sessions with `file_deleted`. The watchdog asks it for all projects, for a call that did not arrive, and ends a room
only when its document is gone at two looks in a row. Somebody who joins such a room is looked at twice as well, and only
their own connection is ended. A document without a record is not loaded, nor one with
neither a state nor a file (`text_missing`), and the page asks again. There is no exception: whoever wants one has to know
that the text never comes back. A connection refused
because its document is gone is logged at info.

**Access that changes while something is open:** once it is stored, the API calls `POST /internal/collab/check-access`
with the person, and the project when only their membership changed. `extensions/open-connections.ts` asks the same auth
routes again, with `openFor`, and closes each connection whose answer is another one (`access_changed`). The browser then
connects anew, so there is one place that decides. A round once a minute asks about every open connection, for a call that
did not arrive. A question without an answer (none, a 5xx, 408 or 429) is asked once more after five seconds; any other
4xx is a refusal. To ask never renews a session. Somebody who joins while a call comes in is asked about once more.

`sessionMsLeft` is null in an answer when the sign-in is over. One that only ran out leaves the document open: in a round,
and in a call with a project, it closes the connection only when it had time left at the answer before. A call without a
project says that sign-ins of the person were ended. From then on each of their connections has to be signed in once more,
and one whose sign-in is over is closed, whatever ended it, also when the answer comes only in a later round.

What still waits to be handled when a connection is closed here is left out, and the browser keeps it as not sent; when a
browser leaves by itself it is taken. Of a browser's cookies only the one of the session goes to the API. The page names
its person in the address (`?user=`), and the API answers `other_user` before anything about the membership, so text
typed by one is never sent as somebody else.

**A change that is allowed at one path only**, such as an agent's edit, goes through
`LiveDocumentGateway.transactAt`: it holds the file's row while the change is made, and makes none when the file is
elsewhere. Load the room before the row is held, because loading queries the database. What fails before the change began
is a `CollaborativeDocumentUnavailableError` and answered with 503, which promises the API that nothing was changed.

**Line endings:** the shared `Y.Text` holds `\n` only, because CodeMirror counts a line break as one character; a `\r`
in it shifts every offset behind it. The byte order mark a file may start with stays out as well. The text of a whole file
enters a document through `seedFromFile` or `editableText`, a piece of text through `withUnixLineEndings`, and text that
leaves it for a file or the API goes through `PersistenceExtension.fileText`. That puts the mark and the file's endings
back from the file itself, and falls back on what the document's `file` map keeps of them (`src/line-endings.ts`). A state
saved with the mark in its text loses it when it is loaded or read, before the journal observes it (`dropByteOrderMark`): a
closed document and its open room give the same text for the same version.

**Who is here:** a client id is here or gone when the connection that publishes it says so, or closes. The guard
(`extensions/awareness-guard.ts`) ignores what a client says of others, because every client gives up silent peers for
its own screen and tells the server. Peers and the server still give up an id that is silent for thirty seconds;
`extensions/presence-beat.ts` asks clients every twelve to renew, since a page in the background cannot rely on its own
timers. A connection keeps 32 ids bound; its oldest unused one makes room for a new one, so nobody is hidden for having
had to change ids. Never refuse text because of a binding: it says who published first, not who wrote. Assistants are
renewed and removed by their publisher alone (`agent-presence.ts`).

**Hocuspocus gaps we close; do not remove these without the tests in `apps/collab/tests/`:**

- A client that leaves during setup, or whose document fails to load, gets no `onDisconnect`. `server.ts` gives back its
  session row and connection slot itself. `room-sessions.ts` orders the row's open and close per room. A row left behind
  makes the file refuse every save and delete.
- The document of a load that fails is not destroyed, and its timer runs for ever. `failed-loads.ts` destroys it; a test that
  makes its own `Server` calls `destroyFailedLoads` too, or Jest does not exit.
- A closed room is unloaded twice, so reopening it in between gives two diverging documents.
  `extensions/unload-guard.ts` prevents that.

v4 migration notes: `new Server()` replaces `Server.configure()`; the live-document map moved to
`server.hocuspocus.documents`; the auth hook reads request headers via web `Headers.get()` and sets
`connectionConfig.readOnly` (v4 `onConnect` no longer exposes `connection`). Migrating `apps/collab` to ESM (
`type: module`, node16 resolution, explicit `.js` import specifiers) removed the old `createRequire('yjs')` CJS
workaround.

