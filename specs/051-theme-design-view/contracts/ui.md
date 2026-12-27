# Contract: User interface

## Layout

```text
┌ [ Design | YAML ]  undo redo        comparison · path ┐┌ PDF sample ┐
│ Based on: Default theme  ▾                             ││            │
│ [ Defined here (6) | All settings ]     search…        ││            │
│ ▾ Headings                                             ││            │
│    Colour            ■ 1A4E8A        set here   ⋯      ││            │
│    Size, level 1     − 27 pt +       Default theme     ││            │
│    More settings (31)                                  ││            │
│ ▸ 4 values equal to the Default theme                  ││            │
│ 2 settings are not recognised — show in YAML           ││            │
└────────────────────────────────────────────────────────┘└────────────┘
```

`[Design | YAML]` and `[Defined here | All settings]` are `SegmentedControl`s. The panel works from 240 px wide: a row then puts its control under its label.

## A setting's row

- Label, control, origin, menu. The origin is text, never colour alone.
- **Menu**: Reset · Follow *parent* / Keep fixed here · Show in YAML · About (description, setting name, accepted values).
- **Not accepted**: the file's value as written, an icon, and the consequence for the PDF. No choice looks selected.
- **Calculated**: the expression as text and its result, with "Use a plain value".
- **Overridden**: "Level 1 has its own colour", as a link; or "The project's page size, A4, is used in exports".
- **Read-only**: values are shown and controls are disabled with the reason.

## Rules

| Situation | Behaviour |
|---|---|
| Nothing defined | "This theme changes nothing yet", then the common settings of every group |
| Defined here | Exactly the settings in the file; equal values folded, with their number |
| Several selected | "Follow parent for 3 settings"; asks first when the look would change, listing each value before and after |
| Changing the parent | A dialog lists what would change, before confirming |
| File cannot be read | The problem and its line, "Open line 12 in YAML"; no controls |
| Parent missing | "house-theme.yml cannot be found, so exports ignore this whole theme"; inherited values are "unknown" |
| Colleague changes a setting in view | The row updates; an open, untouched control updates too; one with unsaved input says that the value changed and lets the member keep theirs or take the new one |
| Search | Matches label, description and setting name; results stay in their groups; the number of results is announced |

## YAML view

Everything it does today, plus the button after a value, `Alt-Enter`, and the menu entry "Show in Design". The popup holds the same control and messages as the Design row.

## Accessibility

Each group is a region with a heading. Each control's name includes its group ("Headings, colour"). Changes made by a reset or follow are announced. All of it works in light and dark, and with the keyboard alone.
