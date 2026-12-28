# Data Model: Easier PDF Theme Editing

Nothing is stored in the database. The theme file is the only record of a theme; everything below is derived from it, generated at development time, or kept in the browser.

## SettingFact (generated, committed)

What is known about one setting. It replaces `ThemeSettingDescriptor`.

| Field | Meaning |
|---|---|
| `key` | Dotted name, such as `heading.h1-font-color` |
| `group` | The part of the document it belongs to (below) |
| `part`, `side` | For groups with parts: which part, such as `Level 2` or `Heading row`, and for headers and footers which pages |
| `section` | Small heading under "More settings", such as Text, Space or Border |
| `label` | Plain name shown to members, unique within its group, part and side |
| `description` | One sentence on what it does; never empty |
| `documentation` | Page and anchor in the renderer's documentation, when it has one |
| `common` | Whether it is among a group's common settings |
| `forms` | One or more accepted `ValueForm`s |
| `defaultValue` | As written in the default theme, when it sets one |
| `fallsBackTo` | Settings the converter uses when this one is not set: the first that is set, or else what the last one comes to |
| `sameAs` | Other names of the same setting (older names) |
| `followsText` | Set when the surrounding text decides while the setting has no value |
| `effect` | Set when the renderer never reads the setting itself: only calculations use it, or nothing does |
| `overrides` | More general settings this one wins over, and when (always, or only for prepress) |
| `onInvalid` | `ignored`, `misrendered` or `fails`, with what is used instead |
| `stopsAt` | Values that stop the export although a wrong word may not: a number, `true`, `false`, a list, a list of one value, an empty list |
| `source` | `documentation`, `renderer` or `correction` |
| `contributedBy` | The extension it belongs to, if any |

**Rules**: keys and `sameAs` names are unique after normalising spelling. Every `fallsBackTo` and `overrides` target exists. A `correction` has a reason.

## ValueForm

| Form | Content |
|---|---|
| `colour` | Hex, CMYK or RGB list; whether `transparent` is accepted |
| `font` | A family name |
| `length` | Accepted units; whether negative; range if limited |
| `number` | Whether whole; range if limited |
| `choice` | Words; `wordLabel` gives each a plain name |
| `flag` | On or off, with the words that mean each |
| `sides` | A form repeated for 1 to 4 parts, with the order of the parts, the numbers of values allowed, and parts without effect |
| `pair` | Two values, such as width and height |
| `list` | A list of values, with a name for each when their number is fixed |
| `text` | Free text, what it means to the renderer (AsciiDoc, widths …), and whether a number needs quotes |
| `image` | An image macro or path |
| `map` | Values under names of the author, such as the font catalogue; never judged |
| `unknown` | Shown as written, never judged |

## SettingFamily

Settings whose names the author partly chooses: `role.<name>.*`, `admonition.icon.<name>.*`, `admonition.label.<name>.*`, `font.catalog.<family>.*`. A family has a name pattern and the facts of the properties it accepts. Roles and custom admonitions can be added, renamed and removed by members; a name is unique in its family across the theme and its parents, ignoring capitals, and its allowed characters depend on the family (research R14); fonts are declared through the font control. The five list markers have fixed names, so each has facts of its own. A name that was added but has no value yet exists only in the open editor.

## SettingGroup

Page · Text · Headings · Abstract · Links · Inline text · Lists · Code · Quotes · Verses · Admonitions · Sidebars · Examples · Tables · Images and captions · Title page · Contents · Header and footer · Footnotes · Index · Fonts · Roles · Extensions. The order is fixed. Every fact belongs to exactly one. A group may have ordered parts, of which the first is the general one; `contracts/ui.md` lists them. A setting of a part follows the setting of the same name in the general part through `fallsBackTo`.

## ThemeSource (derived from the text)

A second result of the parse that `ParsedTheme` comes from, never of another reader.

| Field | Meaning |
|---|---|
| `definitions` | Each place a setting is written: key, spelling, value text, position, line, parts |
| `blocks` | Each name with settings in it, with its place |
| `parents` | The `extends` targets, in order |
| `families` | Declared fonts |
| `mergesFamilies` | Whether the fonts of the parents stay available |
| `repeated` | Definitions and whole blocks that a later one in the file replaces, with their lines |
| `unrecognised` | Definitions matching no fact and no family |
| `problem` | Message and line, when the text cannot be read |

## ThemeChain

The edited theme and all its ancestors in load order. Each entry has a name, a kind (`bundled` or `project`), its path and text (a `missing` entry keeps its path, so that it can be fetched), and a state: `loaded`, `missing`, `unreadable`, `outside-project`, `unsupported-name`, `repeated` or `too-many`. With any project parent missing or unreadable, the chain is `broken` and inherited values are `unknown`.

## EffectiveSetting

What a control shows.

| Field | Meaning |
|---|---|
| `state` | `defined`, `inherited` or `unknown` |
| `written` | The text in this file, when defined |
| `value` | The value the renderer uses |
| `origin` | The theme and line it comes from, the more general setting it follows, or the renderer itself, which fills in a few |
| `judgement` | `accepted`, `calculated`, `not-accepted` (with the consequence) or `not-judged` |
| `equalsInherited` | Whether a defined value equals the inherited one at present |
| `ineffective` | Other definitions of the setting that have no effect, with their lines |
| `overriddenBy` | More specific settings or project options that win |
| `usedBy` | Definitions in this file calculated from it |
| `inherited` | The value and origin it would have if this file did not set it; absent when that is unknown |
| `calculatedByParents` | Settings a parent has already calculated from its own value of this one, which do not follow a change here |

## ThemeEdit

`set value` · `set part` · `reset part` · `reset` (one or several keys, also to let values follow the parent) · `remove name` · `rename name` · `set parents` · `use project font`. The result is a list of text edits or a refusal with a reason.

**States of a setting**

```text
inherited ──set──▶ defined ──reset / follow parent──▶ inherited
defined ──parent changes──▶ defined      (value stays; equalsInherited may change)
inherited ──parent changes──▶ inherited  (value follows)
```

## Browser preferences

`themeEditorView`: `design` (default) or `yaml`. `themeEqualValuesFolded`: true by default. Neither is sent to the account.
