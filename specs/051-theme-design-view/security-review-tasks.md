# Security and architecture review of the tasks

**Date**: 2026-12-27 · **Reviewed**: tasks, plan, contracts and the changes made for the approved mockup · **Method**: reading the documents. No code of this feature exists yet.

**Open findings**: none. One gap was found and closed.

| # | Gap | Severity | Closed by |
|---|---|---|---|
| 1 | Role names typed by a member and family names read from font files become YAML keys. The contract encoded values only, so such a name could have added settings or reached an object's prototype (CWE-74, CWE-1321) | Low | `contracts/theme-source.md`, guarantee 6; tasks T019, T028 and T055 |

**Order**: the shared limits (T014), the encoded edit (T019) and the write check (T022) all come before the first control that changes a file (T027).

**Sound as written**

- Hostile themes, chains, values and names each have a task that tests them (T014, T019, T028).
- Swatches are painted from a parsed colour (T024). Text from extensions is shown as text, and documentation links are built only from the facts (T035).
- The documentation archive is checked against a checksum and read as data, only when a developer runs the command (T001).

**Architecture**: no refactor tasks. The old lookup, descriptor file and theme seed are replaced, not kept beside the new ones (T004, T008, T012, T058). `ColourArea` is new code because no existing component or installed package does it.
