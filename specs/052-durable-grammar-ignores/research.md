# Research

Measured on harper.js 2.7.0 and 3.2.0 in Node 24.

## R1. What breaks in an upgrade

- **Finding**: The TypeScript declarations of 2.7.0 and 3.2.0 are identical. After importing the ignores saved by 2.7.0,
  3.2.0 reported 7 of 8 ignored issues again. It has 971 rules instead of 823; `NobelPeacePrize` and `SneakedSnuck` are gone.
- **Decision**: Save our own records and stop storing the engine's hashes.
- **Rejected**: Converting hashes at each upgrade. It needs both engines and every document, each time.

## R2. Hiding an issue without hiding what it covers

- **Finding**: The engine reports one of several overlapping issues. For a 321-character sentence it reported only
  `LongSentences`; after that was ignored, it reported the misspellings inside. Both versions do this.
- **Decision**: The worker checks the passage, ignores the matching issues in the engine, and checks again until no
  reported issue matches a record. It then clears the engine's ignores, so nothing carries over to another passage or file.
- **Rejected**: Only filtering the results, which would hide the covered issues for good. Turning off the engine's merging
  and doing it ourselves, which would copy a private rule of the engine.

- **Decision**: What the reader did not ignore is put back when the engine drops it. The engine's own ignore compares
  little more than the word before an issue, so it also drops other uses of the same word.

## R3. What identifies an issue

- **Decision**: Rule, flagged words, and up to three words on each side in the same passage. Runs of white space count as
  one space. Position is not used.
- **Decision**: Context is cut to the 100 characters nearest the issue. Flagged text over 2,000 characters is saved as its
  first and last 900 characters around a marker with its length and a checksum, so an edit in the middle still counts.
- **Decision**: A record whose rule the engine no longer has matches any rule. The worker reads the rule names from the
  engine's own configuration.
- **Decision**: More whole words may stand before or after the saved ones when the file has the saved words in one place
  only. A writer who ignores an issue and types on would otherwise see it again, which never happened with the checker's
  own ignores. The client counts the places over all passages of the file; with more than one, only an exact match
  counts, so an ignored issue never hides several others.
- **Rejected**: Text anchors as used by review comments. They follow a passage through edits; an ignore must end with them.

## R4. How the browser gets the records

- **Finding**: A whole-document check covers included files. The engine keeps imported ignores while files are switched, so
  today a file's ignores can also apply when it is checked as an included file.
- **Decision**: Load all of the user's records for the project in one request, and match each file with its own.
- **Rejected**: One request per file, which means up to 200 requests for a large book.

## R5. Saving

- **Decision**: One `POST` per ignored issue. A unique key per user, document and content makes a repeat harmless. The
  content key is a SHA-256 made in the repository adapter, because the text can be longer than a PostgreSQL index allows.
- **Decision**: The issue is hidden at once. If saving fails it is shown again with a message above the text,
  because the Writing panel can be closed when an issue is ignored from its tooltip.
- **Decision**: No `DELETE` yet. Nothing would call it until there is a list with undo.

## R6. Testing the real engine

- **Finding**: Jest cannot import harper.js directly: it is an ES module and Jest here runs CommonJS. Bundling it with
  esbuild in memory and passing the WebAssembly file as a data address works, in about 1.1 seconds.
- **Decision**: Move the engine code from the worker file into `local-engine.ts`, which receives the harper.js module.
  The worker and the tests then run the same code.
- **Decision**: Before the upgrade, save what 2.7.0 reports for a set of sample passages as a fixture of records. The same
  test then proves on 3.2.0 that they stay hidden.

## R7. License notices

- **Finding**: `generate-harper-notices.mjs` needs cargo and a checkout of Harper at the same version. Cargo is installed.
- **Decision**: Run it with a checkout of the tag `v3.2.0`, and update the version in `build-third-party-notices.mjs`.
