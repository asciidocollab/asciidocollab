# Security and architecture review of the plan

**Date**: 2026-12-27 · **Reviewed**: spec, plan, research, data model, contracts · **Method**: reading the documents and the code they rely on. No code of this feature exists yet.

**Open findings**: none. Four gaps were found in the first version of the plan and closed in it.

| # | Gap | Severity | Closed by |
|---|---|---|---|
| 1 | Typed text and font names, which come from uploaded files, are written into a shared YAML file. Unencoded, a name with a line break could add settings to it (CWE-74) | Medium | One encoded scalar per value; the result is parsed and compared before it is applied (`contracts/theme-source.md`, guarantees 2 and 6) |
| 2 | Limits applied to each file, so a chain of 32 themes could cost 32 times the allowance and freeze the tab (CWE-400) | Medium | One shared allowance per chain (research R5) |
| 3 | The plan implied a second font reader, although a bounds-checked one exists | Low | `font-metrics.ts` is extended (research R12) |
| 4 | Two theme readers would judge the same finished document | Low | The line reader stays only for completion (research R6) |

**Sound as planned**

- Parent themes resolve through the existing sandbox path resolver, and only to files the project already gave this member.
- Write access stays with the collaboration server. The browser's check is a convenience, stated as such.
- No document text, theme or font leaves the browser. No endpoint, permission or log field is added.
- The documentation archive is fetched by a developer's command, checked against a checksum and read only as data.
- Layers are respected: `shared` stays browser-safe and imports no inner server package; `web` does not import `domain`.

**To check in the implementation**: hostile font names, hostile typed values, a chain at the limits, parent paths that leave the project, and new regular expressions for linear time.
