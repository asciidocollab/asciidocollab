# Grammar engine interface (`HarperEngine`)

- `lint(segmentText, ignored)` returns the issues no record in `ignored` matches, including issues that an ignored one
  covered. `ignored` defaults to none. The engine keeps no ignores after the call, even when it fails.
- `ignore`, `importIgnoredLints` and `exportIgnoredLints` are removed.
- `applySuggestion` is removed: nothing called it, and it could not find an issue that an ignored one covered. The editor
  applies fixes itself, from the replacement in the report.
- Everything else is unchanged.

A record may carry `exactOnly`: its words stand in several places of the file, so only the very same
context matches.

`HarperWorkerClient.lint` accepts the records of each passage's file. Its cache depends on the passage and on those
records that could match it, so a new record affects only the passages it is about.

## Behaviour the real-engine tests hold

- Place, rule, message and fixes for sample passages, one with emoji before the issue
- Offering a replacement, a removal and an insertion
- Adding and clearing dictionary words
- British and American spelling
- Switching a rule off and restoring it
- `Dashes`, `UseEllipsisCharacter`, `SentenceCapitalization` and every other rule name used in `apps/web/src` exist
- Ignoring an issue shows the issue it covered
- Records made with 2.7.0 still hide their issues
