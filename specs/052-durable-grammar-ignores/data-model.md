# Data Model

## Ignored issue (`IgnoredIssue`, table `ignored_issues`)

| Field | Type | Rules |
|---|---|---|
| id | UUID | |
| userId | UUID | Owner. Deleted with the user |
| documentId | UUID | A `FileNode`. Deleted with the file |
| rule | text | 1 to 100 characters |
| text | text | 0 to 2,000 characters. Empty when the issue is about white space |
| before | text | 0 to 100 characters |
| after | text | 0 to 100 characters |
| createdAt | timestamp | |
| contentKey | text | Database only: SHA-256 of rule, text, before and after |

- Lengths count UTF-16 units. Text is cut between whole characters. U+0000 and text that is not well-formed Unicode are
  refused.
- Unique on `(userId, documentId, contentKey)`. Saving the same issue again keeps the first record.
- At most 5,000 per user and project. Saving another removes the oldest, in the same transaction.
- Records are never changed after they are saved.
- A cloned project gets none.

## Replaced

`IgnoredLint`, its id, port, repositories, use cases, table and `ignoredLintsJson`. Saved data in the old format is dropped.
