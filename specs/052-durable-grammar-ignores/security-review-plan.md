---
document_type: security-review
review_type: plan
assessment_date: 2026-12-29
codebase_analyzed: asciidocollab
total_files_analyzed: 6
total_findings: 2
overall_risk: LOW
critical_count: 0
high_count: 0
medium_count: 0
low_count: 2
informational_count: 0
owasp_categories: [A10]
cwe_ids: [CWE-20, CWE-176]
asvs_version: unknown
asvs_requirements: []
mitre_techniques: []
coverage_complete: true
---

# Security Review: Plan

Reviewed: spec.md, plan.md, research.md, data-model.md, contracts/api.md, contracts/engine.md. An architecture review of
the same documents found no violations.

## Findings

### SEC-001 (Low): A NUL character in a field would end in a server error

- **Location**: contracts/api.md, `POST /api/documents/:documentId/ignored-issues`
- **CWE**: CWE-20. PostgreSQL text cannot hold U+0000, so the request would fail with 500 instead of 400.
- **Fix**: The shared schema refuses U+0000 in every field. Status: added to the data model.

### SEC-002 (Low): Cutting text can split a character

- **Location**: research.md R3
- **CWE**: CWE-176. A cut between two halves of an emoji leaves text that is not valid Unicode. It is changed or refused
  when stored, and the record then never matches.
- **Fix**: Cut between whole characters, and refuse text that is not well formed. Status: added to the data model.

## Confirmed

- Owner and membership are checked in the use cases; the owner comes from the session, never from the request.
- Records are limited in size and number, and a user can only push out their own records.
- Saved words are compared and never rendered, run or logged.
- The engine keeps no ignores after a check, so one file's records cannot affect another file.
- The decision not to rate limit is recorded with its reason.
