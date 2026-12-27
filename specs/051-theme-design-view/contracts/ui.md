# Contract: User interface

Matches the mockup the owner approved on 2026-12-27.

## Layout

```text
┌ [ Design | YAML ]  undo redo        comparison · path ┐┌ PDF sample ┐
│ Based on  Default theme  ▾                             ││            │
│ [ In this theme (6) | All settings ]   search…         ││            │
│ ▾ Headings                                             ││            │
│   [ ✎All levels | ✎1 | ✎2 | 3 | 4 | 5 | 6 | Chapters ] ││            │
│   ✎ Colour ?          ■ 1A4E8A             ≡  ⋯        ││            │
│      Level 2 has its own value… Compare levels         ││            │
│   ↳ Style ?           Bold ▾               ≡  ⋯        ││            │
│   More settings (9)                                    ││            │
│ ▸ 4 values equal to Default theme                      ││            │
│ 2 settings are not recognised: … Show in YAML          ││            │
└────────────────────────────────────────────────────────┘└────────────┘
```

`[Design | YAML]`, `[In this theme | All settings]` and the switches of parts are `SegmentedControl`s. The panel works from 240 px wide: a row then puts its control under its name, and a switch wraps.

## A setting's row

Origin icon, name, control, compare button (only for a setting that several parts share), menu.

- **Origin** is an icon with a tooltip and the same words for screen readers. No visible "Defined here" text.

| Icon | Words |
|---|---|
| Pencil | Set in this theme |
| Arrow | From *parent* |
| Link | Same as *another setting*, such as "all levels" |
| Equals | Set in this theme, to the same value as *parent* |
| Crossed circle | Set in this theme, but not used |

- **Name**: resting on it or pressing it opens the help card. A question mark beside it is always visible. The card has what the setting does, what it accepts, its value if not set and where that comes from, its name in the file, and a link to its page in the Asciidoctor PDF documentation. Pressing keeps it open; `Escape` or a press elsewhere closes it.
- **Menu**, with a second line saying what each entry means:

| The value | Entry | Second line |
|---|---|---|
| comes from the parent | Always use *A4* in this theme | Even if *the default theme* changes |
| is set here, equal to the parent's | Use the value of *the default theme* | Follows that value whenever it changes |
| is set here, and different | Reset to default (*A4*) | The value of *the default theme* |
| is written in the file | Show in YAML | |

- A setting of a role has one more: "Use the colour of the text around it", which writes `~`. It takes the value away that code, a link or a key has of its own, so it is not the same as no value.
- When a value comes from another setting, the entries name that setting instead of the theme.
- **Not accepted**: the file's value as written, marked, and the consequence for the PDF. No choice looks selected.
- **Calculated**: the expression as text and its result. Typing a plain value replaces it.
- **Overridden**: "Level 2 has its own value and will not change", with "Compare levels"; or "This project's PDF options set the page size to A4, so its exports use that".
- **Read-only**: values are shown and controls are disabled with the reason.

## Groups with parts

A group whose settings repeat for several parts has a switch. The chosen part shows its common settings, then "More settings", divided under small headings such as Text, Space and Border.

| Group | Parts |
|---|---|
| Headings | All levels · 1 to 6 · Chapters |
| Abstract | Whole abstract · First line · Title |
| Inline text | Code · Highlight · Keys · Buttons · Menus |
| Lists | All lists · Bullets · Numbers · Checklists · Description lists |
| Code | Whole block · Callout numbers · Explanations · Caption |
| Quotes | Whole quote · Source · Caption |
| Verses | Whole verse · Source · Caption |
| Sidebars | Whole sidebar · Title |
| Tables | Whole table · Heading row · Body rows · Footer row |
| Title page | Whole page · Title · Subtitle · Authors · Revision |
| Header and footer | Header · Footer, then Right-hand pages · Left-hand pages · Style |
| Contents, Admonitions | Their levels and labels, in the same way |

- The switch is the same in "In this theme" and "All settings", and the chosen part stays chosen between them. A pencil marks each part the theme changes.
- Until the member chooses a part, "In this theme" opens on the first part with changes, and "All settings" on the general one.
- In "In this theme", a part without changes says "This theme sets nothing here", with "Show all settings".
- **Compare**: opens the setting for every part, in place, in either list. The default theme gives each of the six heading levels its own size, so no general one decides them, and they are side by side under "All levels".

## Roles and other names

A theme can have any number of roles, so they are not a switch. The Roles group has these parts. Custom admonitions have the same in the Admonitions group, with "Add admonition".

- **Add role** is at the right of the group's heading, outside every role. It opens a name field in place of the chosen role, which shows how to use the name: `[.warning]#text#`. The file does not change until the first value is set.
- **The chosen role** is a button that opens a list with a search field. The list has two parts, "In this theme" and the parent's, each in alphabetical order with its count, and every name has a small sample of its look. Arrow keys, Enter and Escape work from the search field.
- **Rename** and **Remove** are beside it, and wrap under it in a narrow panel. Both are one undo step. A role that comes from the parent has neither, and the disabled button says why; when this theme changes such a role, "Reset" replaces "Remove".
- **Rename** changes the name in every place this file sets the role, and in this file's `$role-…` references to it. It says that documents are not changed: text marked with the old name loses this look until its author writes the new name. The same holds for themes that are based on this one. A rename that would break a calculated value is refused, with its line.

A name is checked while it is typed, and refused with the reason when:

| Name | Reason |
|---|---|
| Already in this theme, also when only capitals differ | This theme already has it |
| Already in a parent or in every document, also when only capitals differ | It is in the list already; choose it there to change it |
| A role with an underscore | The PDF cannot use it; use a hyphen |
| An admonition with a hyphen | The PDF cannot use it; use an underscore |
| Any other character, a first character that is not a letter, or more than 64 | Which characters are allowed |

Each name is in the list once, however often the file writes it. Settings of one role written in different forms are combined. When a whole role block is repeated, the PDF uses only the last one: its values are shown and changed, and a note leads to the unused one. An existing name the PDF cannot use is listed with a warning and can be renamed.

The kinds of admonition that every document has, such as Note, are in the list too, under "In every document". They cannot be renamed or added, and "Reset" takes back what the theme sets for them.

A chosen name shows its common settings as well as those the theme sets, also in "In this theme"; the rest are under "More settings".

The sample shows one extra line in the role the member has chosen, and none before that or while the role has no look.

## Colour

The colour area, a hue bar, a code field, the colours the theme already uses, and "None" where the setting accepts `transparent`. The swatch in the Design view opens it with one press. While dragging, the swatch follows at once; the file and the sample change when the drag ends or pauses for 400 ms, as one undo step. Print (CMYK) colours are shown as written until another colour is picked.

## Rules

| Situation | Behaviour |
|---|---|
| Nothing defined | "This theme changes nothing yet", then the common settings of every group. They stay after the first change, with "Show only what this theme sets" |
| In this theme | Exactly the settings in the file; equal values folded, with their number |
| Several selected | "Let 3 follow"; asks first when the look would change, listing each value before and after |
| Changing the parent | A dialog lists what would change, before confirming, and names the fonts that the PDF would not find from the folder of this theme |
| A theme that extends nothing | It says so, and offers to build on the default theme to see what was really changed |
| File cannot be read | The problem and its line, "Show in YAML"; the settings that were read last are faded and cannot be used |
| A value stops the PDF | The sample says so, stays at the last one that worked, and leads to the setting |
| Parent missing | "house-theme.yml is not in this project", and that the PDF uses nothing from this theme; inherited values are "unknown" |
| Colleague changes a setting in view | The row updates; an open, untouched control updates too; one with unsaved input stays in place, keeps the input, and when it is entered says that the value changed and lets the member use theirs or keep the new one |
| Search | Every word must match the name, group, part, description or setting name; results stay in their groups and name their part; the number of results is announced |

## YAML view

Everything it does today, plus:

- a button after each value of a known kind (a swatch for a colour), and `Alt-Enter` on the line;
- one press reaches the choice: the popup shows the colour area, or the whole list of words or fonts, without a second control to open;
- the popup also shows the name, the description, the message for a wrong value, the default, "Reset to default", "Show in Design" and the documentation link. `Escape` closes it and returns to the cursor;
- resting on a setting's name shows its description and what it accepts.

## Accessibility

Each group is a region with a heading. Each control's name includes its group and part ("Headings, Level 2, colour"). The colour area and hue bar work with the arrow keys. Changes made by a reset or follow are announced. The page itself never scrolls because of hidden text. All of it works in light and dark, and with the keyboard alone.
