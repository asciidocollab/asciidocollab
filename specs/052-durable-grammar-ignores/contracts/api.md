# API

Both routes need a session. Neither is rate limited: they are cheap, signed-in only, and the record limit bounds them.

## `GET /api/projects/:projectId/ignored-issues`

The caller's own records for every file of the project.

- `200` `{ "data": { "issues": [{ "documentId", "rule", "text", "before", "after" }] } }`
- `403` when the caller is not a member, or the project does not exist

## `POST /api/documents/:documentId/ignored-issues`

Body: `{ "rule", "text", "before", "after" }`, with the limits in the data model and no other fields.

- `201` `{ "data": { "documentId", "rule", "text", "before", "after" } }`, also when it was already saved
- `400` when the body is invalid. The message names the field and never repeats its value
- `403` when the caller is not a member, or the document does not exist

## Removed

`GET` and `PUT /api/documents/:documentId/ignored-lints`.
