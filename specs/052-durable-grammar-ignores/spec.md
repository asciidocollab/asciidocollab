# Feature Specification: Ignored Grammar Issues Survive Checker Upgrades

**Feature Branch**: `052-durable-grammar-ignores`

**Created**: 2026-12-29

**Status**: Draft

**Input**: User description: "Ignored grammar issues survive grammar-engine upgrades, and the engine is upgraded to harper.js 3.2.0. Save each ignored issue as our own record, matched by our own code, instead of the engine's opaque hashes. Add tests against the real engine so that an upgrade that breaks behaviour we rely on fails visibly."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An ignored issue stays ignored (Priority: P1)

An author ignores a writing issue they disagree with. It stays hidden for them in that document after a reload, on
another device, and after the product ships a newer grammar checker.

**Why this priority**: Today a checker upgrade brings most ignored issues back, because only the checker's own internal
codes are saved. Authors then repeat work they already did, and every upgrade has a cost for users.

**Independent Test**: Ignore an issue, reload, and confirm it stays hidden. Then check the same text with a different
checker version that reports the same issue, and confirm it is still hidden.

**Acceptance Scenarios**:

1. **Given** a flagged issue, **When** the author ignores it, **Then** its mark and its entry in the panel disappear, and
   stay away after a reload and on another device.
2. **Given** an ignored issue, **When** a newer checker reports the same words, in the same context, under the same rule,
   **Then** the issue stays hidden.
3. **Given** an ignored issue whose rule no longer exists in the checker, **When** another rule reports the same words in
   the same context, **Then** the issue stays hidden.
4. **Given** an ignored issue, **When** a different rule reports the same words and the ignored rule still exists,
   **Then** the new issue is shown.
5. **Given** an ignored issue, **When** a collaborator opens the document, **Then** the collaborator still sees it.
6. **Given** a member who can only read the document, **When** they ignore an issue, **Then** it is hidden for them.

---

### User Story 2 - A changed passage is checked afresh (Priority: P1)

When the author edits the flagged words or the words right next to them, the issue is shown again. Edits elsewhere in the
document, including text added above, do not bring it back.

**Why this priority**: An ignore is a judgement about one passage. If it reached further it would hide real mistakes; if
it depended on position, ordinary editing would undo it.

**Independent Test**: Ignore an issue, add a paragraph above it and confirm it stays hidden. Then change the word next to
it and confirm it is shown.

**Acceptance Scenarios**:

1. **Given** an ignored issue, **When** text is added or removed elsewhere in the document, **Then** it stays hidden.
2. **Given** an ignored issue, **When** the flagged words or an adjacent word change, **Then** it is shown again.
3. **Given** the same word flagged in two different sentences, **When** the author ignores one, **Then** the other stays.
4. **Given** an ignored issue, **When** only the line breaks or spacing around it change, **Then** it stays hidden.

---

### User Story 3 - Ignoring in two open tabs keeps both (Priority: P2)

An author has the same document open twice and ignores a different issue in each. Both are kept.

**Why this priority**: Today the last tab to save replaces everything the other tab saved, without a warning.

**Independent Test**: Open the document twice, ignore one issue in each, reload, and confirm both are hidden.

**Acceptance Scenarios**:

1. **Given** two open tabs, **When** a different issue is ignored in each, **Then** both are hidden after a reload.
2. **Given** an issue already ignored in one tab, **When** it is ignored in the other, **Then** one record exists and no
   error is shown.
3. **Given** saving an ignore fails, **When** the author ignores an issue, **Then** the author is told and the issue is
   shown again.

---

### User Story 4 - The checker is current and safe to upgrade (Priority: P2)

Authors get the current grammar checker, 3.2.0. A maintainer who upgrades it later learns from the automated tests, not
from users, when a behaviour the product relies on has changed.

**Why this priority**: The upgrade brings about 150 more rules and many fixes to false alarms. The tests make the next
upgrade routine.

**Independent Test**: Run the tests on the old and the new checker. Then break one relied-on behaviour and confirm that
a test fails and names it.

**Acceptance Scenarios**:

1. **Given** the new checker, **When** an author opens a document, **Then** issues, fixes, the project dictionary, rule
   settings and both English dialects work as before.
2. **Given** a checker without a rule that the product treats specially, **When** the tests run, **Then** they fail and
   name the rule.
3. **Given** the new checker, **When** the third-party notices are built, **Then** they list the components of the version
   that is shipped.

### Edge Cases

- An issue at the start of its passage has no words before it; that counts as part of the context.
- Writing more after an ignored issue, or in front of it, leaves its own words as they were, so it stays hidden, as long
  as the file has those words in one place only. With several places, the same words with other words around them are
  another issue. An issue without a word on either side does not follow its passage, or the same word would be hidden
  wherever a passage begins with it.
- Two passages with the same words and the same context are treated as one: ignoring one hides both.
- A flagged issue may be a whole long sentence. It can still be ignored.
- The checker shows only one of several issues that overlap. Ignoring it shows the next one, as today: a spelling mistake
  inside a sentence that was ignored for its length must not stay hidden.
- An issue ignored in one file stays hidden when that file is checked as part of a larger document that includes it.
- Ignored issues whose text was deleted match nothing. They are limited in number, and the oldest go first.
- When a file is deleted, or the author's account is deleted, their ignored issues for it are deleted too.
- Cloning a project does not copy anyone's ignored issues.
- If ignored issues cannot be loaded, checking still works and shows every issue.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST save each ignored issue as its own record, holding the rule name, the flagged words, and up
  to three words of context on each side.
- **FR-002**: The saved record MUST NOT contain or depend on data in a format private to the grammar checker.
- **FR-003**: The system MUST hide an issue when a record of the current user in the current document has the same flagged
  words and context, and either the same rule or a rule that the current checker no longer has.
- **FR-004**: Differences in spacing and line breaks alone MUST NOT affect whether a record matches.
- **FR-005**: The system MUST show an issue again when its flagged words or its saved context have changed. Text
  that is only added after the saved words is not a change.
- **FR-006**: The position of an issue in the document MUST NOT affect whether a record matches.
- **FR-007**: Saving one ignored issue MUST NOT remove or change another, and saving the same one twice MUST have the
  effect of saving it once.
- **FR-008**: Ignored issues MUST be readable and writable only by the user who made them, and only while that user is a
  member of the document's project. Any member, including a viewer, can ignore an issue.
- **FR-009**: The system MUST limit the size of each record, and keep at most 5,000 records per user and project. Beyond
  that, the oldest record MUST be removed. An issue of any length MUST still be ignorable.
- **FR-010**: When saving fails, the system MUST tell the user and show the issue again.
- **FR-011**: When loading fails, checking MUST continue and show every issue.
- **FR-012**: Ignored issues MUST be deleted with their file or their user, and MUST NOT be copied when a project is cloned.
- **FR-013**: The words in a record MUST NOT be written to logs or shown to another user.
- **FR-014**: The grammar checker MUST be upgraded to version 3.2.0, with third-party notices that match it.
- **FR-015**: Automated tests MUST run the real checker and fail when any of these changes: the reported place, rule,
  message and fixes of sample issues; applying a fix; the project dictionary; both dialects; switching rules on and off;
  and the existence of each rule that the product treats specially.
- **FR-016**: Applying a fix, the dictionary, rule settings and dialects MUST behave as before.
- **FR-017**: When an ignored issue covers another issue, the other one MUST be shown.
- **FR-018**: In a whole-document check, the issues of each included file MUST be hidden by the ignored issues of that file.

### Key Entities

- **Ignored issue**: One user's decision to hide one issue in one document. It holds the rule name, the flagged words, the
  context before and after, and when it was made. It is unique per user, document, rule, words and context.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Every issue in the test sample that both checker versions report under the same rule and words, and that was
  ignored with version 2.7.0, stays hidden with version 3.2.0.
- **SC-002**: When two tabs each ignore a different issue, both stay hidden after a reload, every time.
- **SC-003**: Adding text elsewhere in a document brings back none of its ignored issues. The one exception is an issue whose
  passage has grown since it was ignored: it is shown again when the same mistake, with the same words around it, is
  written elsewhere.
- **SC-004**: Upgrading the checker again needs no change to saved ignored issues.
- **SC-005**: Removing any rule that the product treats specially makes at least one automated test fail.

## Assumptions

- Version 0.9.0 is not released, so ignored issues saved in the old format are dropped once and not converted. The
  changelog says so.
- Short pieces of document text are now saved with an ignored issue. The server already stores the documents
  themselves, and only the user who ignored the issue can read the pieces.
- If a newer checker flags different words for the same mistake, or reports it under another existing rule, it counts as a
  new issue and is shown.
- Out of scope: a list of ignored issues, undoing an ignore, and any change to how the project dictionary works. Because
  nothing would use it yet, removing a single record is left to the feature that adds undo.
