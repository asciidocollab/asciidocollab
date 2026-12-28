# Quickstart: checking that it works

## Before you start

- `pnpm install`, `pnpm build`, and a built PDF engine (`scripts/dev.sh` builds it when it is stale).
- `scripts/dev.sh`, then open a project and a theme file.

## Automated

```bash
pnpm --filter @asciidocollab/shared test
pnpm --filter @asciidocollab/web test
pnpm --filter @asciidocollab/asciidoc-pdf test:engine
```

Then the pre-merge gate and e2e, as the `quality-gate` skill describes.

## By hand

1. **New theme.** Create `brand-theme.yml`. It opens in Design, says it changes nothing yet and shows common settings. The sample looks like the default PDF. The YAML view shows two comment lines and `extends: default`.
2. **Change values.** Change the heading colour, body font and page margins in Design. YAML contains only those.
3. **Controls in YAML.** Put the cursor on the colour, press `Alt-Enter`: the colour area is already open. Choose another, press `Escape`. Only the colour changed. Undo restores it in one step.
4. **Bananas.** Write `size: bananas` under `page:`. Both views mark it and say the PDF uses A4. Design selects no page size. Other settings still work.
5. **A value that stops the export.** Write `font-color: red` under `heading:`. It is marked as an error saying that the PDF cannot be made.
6. **One setting, several places.** Write `margin: 1in` under `page:` and change only the left side in Design. The file has one `margin` with four parts. Write `margin-left: 2in`: it is reported as doing nothing, with `page.margin` offered.
7. **Parent theme.** Make a second theme with `extends: ./brand-theme.yml`. The sample shows the brand colours. Change the brand's heading colour in another tab: the second theme follows, unless the colour is fixed there.
8. **Missing parent.** Rename the brand theme. The second theme says that its parent cannot be found and that exports ignore the whole theme.
9. **Old full copy.** Open a theme made before this feature. Values equal to the default are folded. "Let them follow" first offers to extend the default theme and shows what would change.
10. **Project font.** Upload a font family without an italic file and pick it as the body font. The member is told what replaces italic, and the export succeeds.
11. **Two people.** One in Design and one in YAML change different settings at the same moment. Both changes stay, and each person's undo takes back only their own.
12. **Heading levels.** Under Headings choose level 2 and give it a colour. In both lists the switch marks level 2, and "Compare levels" shows all six colours. Rest on a name: the help card explains the setting and links to its documentation.
13. **Role.** Under Roles add `warning` and give it a red text colour. The file gets only that role. Write `[.warning]#Careful#` in a document: the export shows it in red. Try to add `Warning`: it is refused. Rename the role to `danger`: the values stay, and one undo brings `warning` back. Remove the role, and undo.
14. **Reader.** As a viewer, both views show values, and no control changes anything.
15. **Font of a parent.** Let a theme extend one that declares a project font. The sample and an export both use that font.
