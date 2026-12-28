# Feature Specification: Easier PDF Theme Editing — Value Controls and Design View

**Feature Branch**: `051-theme-design-view`

**Created**: 2026-12-26

**Status**: Draft

**Input**: User description: "Start an improvement for the theme editor so that it is easier to change by a user." Refined into: ordinary controls (colour pickers, font lists, number steppers, choices) for the values in today's YAML editor, delivered first, then a Design view that offers the same controls without YAML, beside the live PDF sample.

## Background

A PDF theme opens today as YAML text beside a live PDF of a sample document. The text editor completes setting names, explains them on hover, marks mistakes and shows colour swatches. Even so, a member must know that a setting exists, what it is called, how to nest it and how to write its value. The editor lists 315 settings, and a new theme file starts as a full copy of the default theme, so the few lines a member wants to change are lost among the ones they do not.

What the editor knows about those settings is not good enough to build controls on. Its list was compared with the official theme documentation for the renderer version in use (2.3.24):

- About 390 documented settings are absent, counting each heading level and page side separately. Examples: `heading.h1-font-color`, `quote.font-color`, `page.background-image`.
- Of the 279 in both, 78 have a different kind of value. Some only differ in name (a number or a size), but most would get the wrong control. Examples: `heading.chapter-break-before`, which accepts `always` or `auto`, is treated as free text, and `page.size` as a length.
- Some lists of accepted words offer more than is documented, such as `justify` for aligning a table.

## Clarifications

### Session 2026-12-27

- Q: Should the Design view let members change every theme setting, or only the common ones? → A: Every known setting, each with its correct kind and accepted values determined first.
- Q: Should a new theme file start with only a line that builds on the default theme, or with a full copy of it? → A: Only the line; the file grows with the member's changes.
- Q: Which view should a member see when opening a theme file for the first time? → A: The Design view; after that, the view they last used.
- Q: Should the font list let members pick font files they have uploaded to the project? → A: Yes; picking one also declares it in the theme. Uploading from the font list is not included.
- Q: How should the Design view treat defined values that equal the inherited ones? → A: The member decides. A theme can extend another theme, so what is inherited changes whenever that theme changes; an equal value may be deliberate.
- Owner's addition: the Design view shows the settings the theme defines, and all the others when the member wants them.
- Owner's decisions on the approved mockup: the origin of a value is an icon with a tooltip, not text; heading levels and similar parts have a switch that is the same in both lists; one press in the YAML view reaches the colour area; help opens from the setting's name; "Always use A4 in this theme" and "Reset to default (A4)" replace "Keep fixed" and "Reset".
- Q: Can members work with roles in the Design view? → A: Yes, edit and add them there, and rename them. A role name never appears twice, and the list stays usable with many roles.
- Owner's addition: the same setting can be written in more than one place, and the editor must recognise that.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Set values with controls in the YAML editor (Priority: P1)

A member has a theme file open in the YAML editor. Beside each value they can open the control that suits it: a colour picker, a list of fonts or accepted words, a stepper for a size. Choosing a value replaces the text of that value and nothing else. They can still type everything by hand.

**Why this priority**: It is delivered first. It improves the editor members already use, and it establishes safe changes to a single value, on which the Design view depends.

**Independent Test**: In the YAML editor, change a colour, a font, a size and a fixed choice through their controls, and confirm that only those values differ in the file and that the sample shows them.

**Acceptance Scenarios**:

1. **Given** a value whose kind is known, **When** the member opens its control, **Then** the control suits that kind and shows the current value.
2. **Given** an open control, **When** the member chooses a value, **Then** only that value's text changes and the sample updates.
3. **Given** an open control, **When** the member dismisses it without choosing, **Then** the file is unchanged and the cursor is where it was.
4. **Given** the cursor on a value, **When** the member uses the keyboard alone, **Then** they can open the control, choose and return to the text.
5. **Given** a member typing in the text, **When** they do not ask for a control, **Then** none opens or gets in the way of typing, selecting or copying.
6. **Given** a file that says the page size is "bananas", **When** the member opens its control, **Then** no choice is shown as selected, "bananas" is marked as not accepted, and it stays until they choose.
7. **Given** a read-only file, **When** the member views it, **Then** no control can change a value.

---

### User Story 2 - Change the look with ordinary controls (Priority: P1)

A member who knows neither YAML nor theme setting names opens a theme file. The Design view shows controls grouped by what they affect in the document: page, text, headings, links, lists, code, tables and so on. They pick a heading colour, choose a body font, raise the text size, and watch the PDF sample change. They never see or type a setting name.

**Why this priority**: Controls in the YAML editor help with values, but a member must still know the setting and where it goes. This story removes that need.

**Independent Test**: Open a theme file, change a colour, a font, a size and an alignment using only the controls, and confirm that the sample and an exported PDF show each change.

**Acceptance Scenarios**:

1. **Given** a theme file, **When** a member opens it in the Design view, **Then** they see the settings this theme defines, in named groups beside the live PDF sample, and can switch to all settings.
1a. **Given** a theme that defines nothing yet, **When** it is opened in the Design view, **Then** the common settings of all groups are shown, so the member has something to change.
2. **Given** the Design view, **When** the member changes a control, **Then** the sample updates as it does for the same change typed in the YAML view.
3. **Given** a colour setting, **When** the member edits it, **Then** they can pick a colour visually or type a colour code.
4. **Given** a size or spacing setting, **When** the member edits it, **Then** they see its unit, and changing the number keeps that unit.
5. **Given** a setting with a fixed set of accepted words, **When** the member opens it, **Then** they choose from those words, shown in plain language.
6. **Given** a font setting, **When** the member opens it, **Then** they choose from the fonts the theme can use and the font families found in the project.
7. **Given** a value the renderer would not accept, **When** the member enters it, **Then** the control says what is wrong and the theme file is unchanged.
8. **Given** a member who may not modify the file, **When** they open it, **Then** they see the same values and sample, and every control is read-only.

---

### User Story 3 - Move between Design and YAML without losing anything (Priority: P1)

A member who knows themes well has a file with comments, their own ordering, and values calculated from other values. A colleague changes the link colour in the Design view. Only that value changes in the file. Both can switch views at any time, and can work in different views at the same moment.

**Why this priority**: Theme files are shared. A Design view that reformats the file or drops comments would damage other people's work, so it cannot ship without this guarantee.

**Independent Test**: Take a commented theme file, change one value in the Design view, and compare the file before and after: only that value differs. Repeat while a second member edits in the YAML view.

**Acceptance Scenarios**:

1. **Given** a theme file with comments and custom ordering, **When** a member changes one setting already in the file, **Then** only that setting's value changes.
2. **Given** a setting that is not in the file, **When** a member sets it, **Then** it is added beside related settings where there are any, and nothing else changes.
3. **Given** either view, **When** the member switches to the other, **Then** it shows the current content, with nothing to save or convert.
4. **Given** two members in the same theme, one in each view, **When** either makes a change, **Then** the other sees it without reloading and neither loses work.
5. **Given** a change made in the Design view, **When** the member undoes it, **Then** the file returns to its previous content and other members' changes stay.
6. **Given** a value calculated from other values, **When** it is shown in the Design view, **Then** it appears as written, with the result where that can be determined, and can be edited as text or replaced by a plain value.
7. **Given** a file that says the page size is "bananas", **When** a member looks at that setting, **Then** they see "bananas" marked as not accepted, with the accepted choices beside it, and the file changes only when they choose one.
8. **Given** a file that cannot be read as a theme, **When** a member is in the Design view, **Then** it says so, gives the line, offers to open that line in the YAML view, and allows no edits until the file is readable.

---

### User Story 4 - See what this theme changes, and take it back (Priority: P2)

A member returns to a theme after some weeks. Each control shows whether the theme sets it or inherits it. The Design view lists the settings this theme changes, and they reset two of them.

**Why this priority**: It makes experiments safe, but the first three stories are useful without it.

**Independent Test**: Open a theme that sets three settings, confirm exactly those are marked, reset one, and confirm that it leaves the file and that the sample shows the inherited value.

**Acceptance Scenarios**:

1. **Given** a theme that sets some settings, **When** it is shown in the Design view, **Then** each control is marked as set here or inherited, and an inherited one shows the value in effect.
2. **Given** a setting set in the theme, **When** the member resets it, **Then** it is removed from the file and the control shows the value that now applies.
3. **Given** a setting that other values in the file are calculated from, **When** the member resets it, **Then** those values still work, or the member is told which ones prevent the reset.
4. **Given** the Design view showing the defined settings, **When** the member switches to all settings, **Then** the inherited ones appear in the same groups, and switching back lists exactly the settings the file sets.
5. **Given** a page margin written as one list of four, **When** the member changes the left margin, **Then** only the fourth part of that list changes and no second setting is added.
6. **Given** a defined value that equals the inherited one, **When** the member views it, **Then** they see that it is the same as the parent theme for now, and can keep it fixed here or let it follow the parent.
7. **Given** a theme that extends another theme in the project, **When** the parent's heading colour changes, **Then** settings that follow the parent show the new colour here and in the sample, and settings fixed here do not change.
8. **Given** a member about to change which theme this one extends, **When** they choose the new parent, **Then** they see which effective values would change before they confirm.
9. **Given** a general setting and a more specific one that overrides it, such as a colour for all headings and another for first-level headings, **When** the member views the general one, **Then** they are told where it is overridden and can compare the values of all levels in place.

---

### User Story 5 - Reach any setting (Priority: P2)

A member wants to change something uncommon, such as the dots in the table of contents. They search for "contents" and find it, or open "More settings" in that group.

**Why this priority**: Without it, a member has to learn YAML the first time they need something uncommon.

**Independent Test**: For every setting the YAML view offers, confirm that it can be found by group or search and changed in the Design view.

**Acceptance Scenarios**:

1. **Given** any group, **When** the member opens "More settings", **Then** the group's remaining settings appear, each with a plain name and a description.
2. **Given** the search field, **When** the member types an everyday word or a theme setting name, **Then** matching settings from all groups are listed under their group.
3. **Given** a search without matches, **When** the results are shown, **Then** the view says so and offers to clear the search.
4. **Given** the settings of headings, **When** the member chooses level 2, **Then** they see every setting of that level, the common ones first, and the same choice of level in the list of defined settings.
5. **Given** any setting, **When** the member rests on its name or presses it, **Then** they see what it does, what it accepts, its default and a link to its documentation.
6. **Given** a theme with a role `warning`, **When** the member opens Roles, **Then** they can change its colour, add another role by name, see how to use it in a document, rename it, and remove it again.
7. **Given** a theme with 30 roles, **When** the member types part of a name in the role list, **Then** only the matching roles are listed, each once.
8. **Given** a theme with a role `warning`, **When** the member adds or renames another role to `warning` or `Warning`, **Then** it is refused with the reason and the file does not change.
9. **Given** a project with converter extensions that add theme settings, **When** the member opens the Design view, **Then** those settings appear, marked with the extension they belong to.

---

### User Story 6 - Start a theme from a short file (Priority: P3)

A member creates a theme file. It contains only a line saying that it builds on the default theme and a short comment. The sample looks like a PDF without a theme, and the file grows only with what they change.

**Why this priority**: It keeps "what does this theme change" meaningful for new themes, but existing files work without it.

**Independent Test**: Create a theme file, confirm the export matches one made without a theme, change one setting, and confirm that the file contains only that setting beside its opening lines.

**Acceptance Scenarios**:

1. **Given** a project without a theme, **When** a member creates a theme file, **Then** exported documents look the same as before.
2. **Given** a new theme file, **When** the member looks at the defined settings, **Then** the view says there are none yet and shows the common ones, and the first change takes none of them away.
3. **Given** a theme file created earlier as a full copy, **When** it is opened, **Then** its content is unchanged and it works in both views.

### Edge Cases

- **What a theme inherits varies.** A theme may build on the default theme, the renderer's plainer base theme, another theme file, or nothing. Inherited values and the result of a reset must follow the theme's own choice. An earlier full copy names no parent, so a reset there does not necessarily return the default theme's value.
- **The parent changes.** Inherited values follow it, including when a colleague edits the parent while this theme is open. A value equal to the parent's today may differ tomorrow, so equality is never called unneeded or cleaned up automatically.
- **Values a parent calculated do not follow a change here.** When a theme extends the default theme and raises the body text size, the headings keep their size, because the parent calculated them from its own body size. The control for such a setting says so.
- **Several parents.** A theme may extend a list of themes, and each of those may extend others. Later ones override earlier ones, and the member can see which theme a value comes from.
- **Themes that extend each other in a circle** must be reported, and must not block the view.
- **The parent theme is missing or unreadable.** Inherited values are shown as unknown, never as a guess.
- **The parent is renamed, moved or deleted** while other themes extend it. Those themes say that their parent cannot be found, and that exports then ignore the whole theme, including its own settings.
- **One setting, several places.** The renderer accepts the same thing in different ways:
  - *Spelling*: nested or on one line, with hyphens or underscores (`heading.h1-font-size`, `heading_h1_font_size`).
  - *Older names*: `heading.align` for `heading.text-align`, or `blockquote` for `quote`.
  - *Parts*: a margin or padding written as one value, two, three or four.
  - *General and specific*: `footer.padding` and `footer.recto-padding`; `page.margin` and, for prepress output, `page.margin-inner` and `page.margin-outer`; `quote.border-width` and `quote.border-left-width`.
- **The same setting is defined twice** in one file. The control shows and changes the one that takes effect, and says that the other has none.
- **A name that looks right but does nothing**, such as `page.margin-left`: the renderer has only `page.margin` with four parts. The member is told, and offered the setting that works.
- **A project option overrides the theme**, such as the project's page size. The control says so, since changing the theme would have no visible effect in exports.
- **Values with several parts**, such as four margins, may be written as one value or as a list. Changing one part keeps the others.
- **The file already holds a wrong value**: an unknown word ("bananas" as a page size), a number without a sensible unit, text where a colour belongs, one value where several are needed, or a heading with nothing beneath it. No control may show a valid choice, such as the first in its list or black, as if it were the file's value. Other settings stay editable.
- **A value may be wrong or merely unknown to us.** A setting for which the accepted values are not known is shown as written, without calling it wrong.
- **Colours a picker cannot express**, such as print (CMYK) colours and "transparent", are shown correctly and converted only when the member picks a new colour.
- **Settings the Design view does not recognise**, are not hidden: the view says how many there are and leads to them in the YAML view.
- **A colleague changes or resets the setting being edited.** The control must not write a stale value over the colleague's change unless the member goes on to make a change of their own.
- **Dragging in a colour picker** produces many values in a moment. This must not flood the sample, colleagues or the undo history.
- **Project font files** may be damaged, have names that do not reveal their style, or be renamed or deleted after being picked. The font is then shown as unavailable, never silently replaced in the file.
- **The file is empty.** The Design view works, and the first change produces a theme that still builds on the default theme.
- **The connection is lost, or access is withdrawn, while the view is open.** The controls follow the same rules as the YAML view.

## Requirements *(mandatory)*

### Functional Requirements

**What is known about each setting**

- **FR-000a**: For every setting documented for the renderer version in use, and every further setting that renderer reads, the product MUST know the kind of value, the accepted words, the accepted units and range where they are limited, the number of parts, and the default.
- **FR-000b**: These facts MUST come from the official documentation and the renderer itself. Where the two disagree, what the renderer does decides, and the difference MUST be recorded.
- **FR-000c**: A setting that accepts more than one form, such as a page size given as a name or as width and height, MUST be described with all its forms.
- **FR-000d**: Families of settings whose names the author chooses, such as roles and custom admonitions, MUST be described by the properties they accept.
- **FR-000e**: A setting whose accepted values cannot be established MUST be recorded as such, never guessed.
- **FR-000f**: Automated checks MUST fail when a documented setting is missing or differs from its record, and MUST confirm with the renderer that the accepted words take effect. They MUST also run when the renderer version changes.
- **FR-000g**: Completion, explanations, warnings and the controls in both views MUST all use this one description of the settings.

**Views**

- **FR-001**: A theme file MUST offer a Design view and a YAML view of the same content, with the live PDF sample beside either.
- **FR-002**: A theme file MUST open in the Design view until the member chooses otherwise; the last view chosen MUST be remembered for that member and MUST NOT affect others.
- **FR-003**: The YAML view MUST keep everything today's editor does.
- **FR-003a**: The YAML view MUST offer, at each value whose kind is known, the same control the Design view offers for that setting. One press or one key MUST show the choices themselves, such as the colour area or the list of words. It MUST be usable by mouse and keyboard, and MUST NOT get in the way of editing the text.
- **FR-003b**: The controls in the YAML view MUST be deliverable before, and work without, the Design view.
- **FR-004**: Switching views MUST NOT change the file.

**Controls**

- **FR-005**: Both views MUST offer a control suited to each kind of value: colour, font, size or spacing, number, fixed choice, on/off and free text.
- **FR-006**: Every control MUST have a plain-language name. Its description, accepted values, default, theme setting name and documentation link MUST open from that name, in one step.
- **FR-007**: Settings MUST be grouped by the part of the document they affect, with common settings first and the rest under "More settings".
- **FR-007a**: The Design view MUST open showing the settings the file defines, and MUST let the member switch to all settings and back. When the file defines none, it MUST say so and show the common ones, which stay listed after the first change until the member asks for those of the theme only.
- **FR-007b**: Settings that repeat for several parts, such as heading levels, table rows, and the header and footer of right-hand and left-hand pages, MUST be shown one part at a time, in the same way in the list of defined settings and in all settings, with the parts the theme changes marked. Members MUST be able to compare one setting across the parts that share it.
- **FR-008**: Every setting the YAML view offers for the project, including those from enabled extensions, MUST be reachable in the Design view.
- **FR-008a**: Members MUST be able to change the settings of names an author invents, such as roles and custom admonitions, and to add, rename and remove such names in the Design view. Any number of names MUST stay easy to search, and each MUST be listed once. A name that already exists in the theme or its parents, also when only capitals differ, MUST be refused. Which characters a name may have MUST follow the renderer, which differs between roles and admonitions. Renaming MUST be one undo step, MUST keep the values, and MUST tell the member that documents using the old name are not changed. Adding a name MUST NOT change the file before a first value is set. A name the renderer could not use MUST be refused with the reason.
- **FR-009**: Members MUST be able to search settings by plain name, description and theme setting name.
- **FR-010**: Input the renderer would not accept MUST be refused with a reason, without changing the file.
- **FR-011**: The font control MUST offer, in separate groups, the fonts of the theme, the built-in fonts for text (Noto Sans, Helvetica, Times-Roman and Courier) and the font families found among the project's files. Picking Noto Sans MUST declare it as FR-011a says for a project font. Helvetica, Times-Roman and Courier MUST say that they only have Western European letters. It MUST show a font named in the file that is not available as unavailable.

**Editing the file**

- **FR-011a**: Picking a font from the project's files MUST declare it in the theme together with the setting, as one step to undo, and MUST keep every font the theme could already use.
- **FR-011b**: When a font family lacks a file for normal, bold, italic or bold italic, the member MUST be told which ones and what will be used instead, and the theme MUST still render.
- **FR-012**: The theme file MUST remain the only record of the theme.
- **FR-013**: Changing a setting MUST change only that setting's value; comments, ordering, spacing and all other values MUST stay exactly as they were.
- **FR-014**: Setting something not yet in the file MUST add only that setting and any heading lines it needs.
- **FR-015**: Resetting a setting MUST remove it, and any heading left with nothing beneath it, without removing comments or making the file unreadable.
- **FR-016**: Values a control cannot represent MUST be shown as written, MUST be editable as text, and MUST NOT be altered unless the member edits them.
- **FR-016a**: A value in the file that the renderer would not accept MUST be shown as written and marked as not accepted, with the reason, the way to correct it, and what it does to the PDF: ignored, shown wrongly, or no PDF at all. It MUST NOT be shown as a valid choice, or be corrected, replaced or removed without the member's action.
- **FR-016b**: One wrong value MUST NOT prevent the member from changing any other setting while the file can still be read as a theme.
- **FR-016c**: Wrong values MUST be detected for every kind of setting whose accepted values are known, including sizes, spacing, page sizes and numbers, which the YAML editor does not check today. Both views MUST judge a value the same way and MUST NOT mark a value the renderer accepts.
- **FR-017**: When the file cannot be read as a theme, the Design view MUST explain the problem, lead to its line, and make no edits.

**Origin of values**

- **FR-018**: Each control MUST show whether its value is set in this theme or inherited, by an icon with a tooltip and the same words for assistive technology.
- **FR-019**: An inherited value MUST be the one the renderer would use, given the theme's own parent. Where it cannot be determined, the control MUST say so.
- **FR-019a**: Inherited values MUST come from the whole chain of themes this one extends, in the renderer's own order, and each MUST name the theme it comes from.
- **FR-019b**: When any theme in the chain changes, the inherited values and the sample MUST follow without reopening the file.
- **FR-019c**: The live sample MUST render with the whole chain of extended themes, as an exported document does. Fonts and pictures that only a parent theme names MUST be loaded for the sample and for exports.
- **FR-019d**: A defined value equal to the inherited one MUST be marked as the same as the parent at present. It MUST NOT be described as unneeded or removed without the member's decision.
- **FR-019e**: For such values the member MUST be able to choose, one at a time or for several selected at once, between keeping the value fixed in this theme and following the parent, which removes it from this file.
- **FR-019f**: The member MUST be able to choose whether the list of defined settings shows or folds away the values equal to the parent's. The folded part MUST show how many there are. This choice is personal and never changes the file.
- **FR-019g**: Following the parent MUST NOT change the present look. When it would, such as in a full copy that extends nothing, the member MUST see what would change before confirming, and MUST be offered to extend the default theme first.
- **FR-019h**: Members MUST be able to see and change which theme this one extends in the Design view, choosing among the themes supplied with the renderer and those in the project, and MUST see which effective values would change before confirming.
- **FR-020**: The defined settings listed MUST be exactly those the file sets, whichever way they are written.
- **FR-020a**: The product MUST know every way the renderer accepts of writing a setting: spellings, older names, a part of a value with several parts, and general settings with more specific overrides. Each setting MUST appear once in the Design view, however it is written.
- **FR-020b**: Changing a setting MUST change it where the file already defines it, in the form the file already uses. A second definition MUST NOT be added.
- **FR-020c**: When a value with several parts is written in fewer parts than the change needs, it MUST be extended so that the other parts keep their effective values.
- **FR-020d**: When several definitions affect the same result, both views MUST show which one takes effect, following the renderer's own order, and which have no effect.
- **FR-020e**: Resetting a setting defined more than once MUST remove every definition of that same setting, but not a more general or more specific one. Resetting one part of a value with several parts MUST keep the other parts.
- **FR-020f**: A control MUST say when a project option overrides its setting.

**Working together**

- **FR-021**: Changes made with a control in either view MUST reach other members, be saved and appear in the sample on the same terms as changes from the YAML view.
- **FR-022**: Undo and redo MUST work in both views, cover the member's own changes from both views, and treat one continuous adjustment as one step.
- **FR-023**: Members without permission to modify the file MUST see the Design view read-only.

**New files and accessibility**

- **FR-024**: A new theme file MUST contain only a statement that it builds on the default theme and a short explanation, and MUST render as the default theme does.
- **FR-025**: Existing theme files MUST NOT be changed by this feature until a member edits them.
- **FR-026**: Every action in the Design view and every control in the YAML view MUST be possible with the keyboard alone and announced to assistive technology, in both light and dark mode.

### Key Entities

- **Theme file**: The project file that describes a PDF's appearance; the only stored record.
- **Theme setting**: One adjustable property, with a setting name, plain name, description, group, kind of value and accepted values. It may belong to an extension.
- **Setting group**: A part of the document, such as headings or tables, with common and further settings.
- **Parent theme**: A theme this one extends, supplied with the renderer or in the project. It may have parents of its own.
- **Effective value**: The value the renderer uses for a setting, with its origin: set in this theme, inherited from a named theme, or unknown.
- **View choice**: Which view a member last used; personal to that member.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-000**: 100% of the settings documented for the renderer version in use are known to the product with the right kind and accepted values, or are listed as not established; every accepted word offered has an effect in the renderer.
- **SC-001**: Someone who has never seen a theme file can change the heading colour, body font and page margins in under 2 minutes, without the YAML view or documentation.
- **SC-002**: 100% of the settings the YAML view offers can be found and changed in the Design view.
- **SC-003**: Across all theme files kept as examples and test documents in the product, changing any one setting with a control, in either view, leaves every unrelated character of the file unchanged.
- **SC-004**: For every setting, the inherited value shown matches the value the renderer uses, or is shown as unknown; no wrong value is shown.
- **SC-004a**: For every kind of setting, a wrong value placed in the file is marked in both views and left unchanged until the member corrects it; no value used in the product's example themes is marked.
- **SC-004b**: For every known overlap between settings, changing the value through a control changes the rendered result, or the control states beforehand what overrides it.
- **SC-004c**: After a change to a parent theme, every inherited value shown in a theme that extends it matches the renderer's value again, and no fixed value has changed.
- **SC-005**: A change in the Design view appears in the sample as soon as the same change typed in the YAML view does.
- **SC-006**: Controls respond to input within 100 milliseconds, including while the sample is rendering.
- **SC-007**: A document exported with a newly created, unedited theme file is visually identical to one exported without a theme.
- **SC-008**: Two members editing different settings at once, one in each view, lose none of their changes.

## Assumptions

- Which files count as themes, who may edit them, and how a project selects its theme do not change.
- The sample document stays as it is, with two additions: it renders with the whole chain of parent themes, and shows one extra line in the role a member has chosen.
- Font files are uploaded to the project as today, not from the font list.
- Out of scope: ready-made theme galleries, clicking the PDF sample to find a setting, converting existing full-copy themes automatically, and editing converter extensions.
- The names and descriptions are in English, like the rest of the interface.
