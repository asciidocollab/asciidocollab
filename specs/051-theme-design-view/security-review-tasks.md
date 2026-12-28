# Security and architecture review of the tasks

**Date**: 2026-12-27 · **Reviewed**: tasks, plan, contracts and the changes made for the approved mockup · **Method**: reading the documents. No code of this feature exists yet.

**Open findings**: none. One gap was found and closed.

| # | Gap | Severity | Closed by |
|---|---|---|---|
| 1 | Role names typed by a member and family names read from font files become YAML keys. The contract encoded values only, so such a name could have added settings or reached an object's prototype (CWE-74, CWE-1321) | Low | `contracts/theme-source.md`, guarantee 6; tasks T020, T029 and T057 |

**Order**: the shared limits (T015), the encoded edit (T020) and the write check (T023) all come before the first control that changes a file (T028).

**Sound as written**

- Hostile themes, chains, values and names each have a task that tests them (T015, T020, T029).
- Swatches are painted from a parsed colour (T025). Text from extensions is shown as text, and documentation links are built only from the facts (T036).
- The documentation archive is checked against a checksum and read as data, only when a developer runs the command (T001).

**Architecture**: reviewed again on 2026-12-27, before implementation, against the code on main. Findings and changes are in `architecture-review.md`. The old lookup, descriptor file and theme seed are replaced, not kept beside the new ones (T005, T009, T013, T060). `ColourArea` is new code because no existing component or installed package does it.
