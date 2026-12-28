/**
 * @file What the renderer does differently from its documentation, setting by setting.
 *
 * The documentation is the source of what a setting accepts, except where the renderer was seen doing
 * something else. It also does not say what a wrong value does, so that is recorded here as well,
 * wherever it differs from what is usual for the form (see `judge-theme-value.ts`). Each entry says what
 * was seen, and the engine tests of `packages/asciidoc-pdf` hold it against the renderer that ships.
 * `generate-theme-facts.mjs` merges these into the generated facts.
 */

import type { GeneratedSettingFact, LengthUnit, ValueForm } from './setting-fact';

/** Replaces facts of the settings it names, with the reason. */
export interface ThemeFactCorrection extends Partial<Omit<GeneratedSettingFact, 'key' | 'source'>> {
  /** Dotted names. A `*` stands for any part of a name. */
  readonly settings: readonly string[];
  /** What the renderer does, and why that differs. */
  readonly reason: string;
  /** For a name that is no setting, although the documentation or the source suggests it. */
  readonly removed?: boolean;
}

const ABSOLUTE: readonly LengthUnit[] = ['pt', 'in', 'cm', 'mm', 'px', 'pc'];
const LENGTH: ValueForm = { kind: 'length', units: ABSOLUTE };
const LINE: ValueForm = { kind: 'choice', words: ['solid', 'dashed', 'dotted'] };
const EDGES = ['top', 'right', 'bottom', 'left'];
const STYLES = ['normal', 'bold', 'italic', 'bold_italic'];
/** The languages with rules that load. The library has files for Croatian and Slovak too, and those stop the export. */
const LANGUAGES = 'en en_us en_uk ca cs da de de1 de2 es et eu fi fr ga hsb hu hu1 ia id is it la lt mn ms nl no pl pt ru sv'.split(' ');
const INLINE = ['button', 'codespan', 'kbd', 'link', 'mark', 'menu'];

/** Every correction. A later one wins over an earlier one for the same setting. */
export const THEME_FACT_CORRECTIONS: readonly ThemeFactCorrection[] = [
  // Names that are no settings, and settings nothing reads.
  {
    settings: ['*.text-decoration', '*.text-decoration-color', '*.text-decoration-width'].flatMap((name) => [`abstract${name.slice(1)}`, `abstract.title${name.slice(1)}`]),
    reason: 'Documented, but the converter decorates only headings, captions, links, roles and the table of contents.',
    effect: 'none',
  },
  {
    settings: ['base.text-decoration', 'base.text-decoration-color', 'base.text-transform', 'callout-list.text-align', 'caption.end'],
    reason: 'Documented, but no code of the renderer reads it.',
    effect: 'none',
  },
  {
    settings: ['admonition.label.line-height', 'admonition.label.<name>.line-height'],
    reason: 'The label is always one line, drawn with a fixed line height.',
    effect: 'none',
  },
  {
    settings: ['code.linenum-font-color'],
    reason: 'Only the Pygments highlighter uses it. The app always highlights with Rouge, whose own theme has the colour.',
    effect: 'none',
  },
  {
    settings: ['conum.font-kerning'],
    reason: 'Callout numbers are drawn one character at a time, so there is nothing to kern.',
    effect: 'none',
  },
  {
    settings: ['base.border-width', 'base.border-radius', 'base.line-height-length', 'horizontal-rhythm', 'vertical-rhythm'],
    reason: 'Only the calculations of other settings use it; the converter never reads it.',
    effect: 'calculations',
  },
  ...['large', 'small'].map((size): ThemeFactCorrection => {
    const role = size === 'large' ? 'big' : 'small';
    return {
      settings: [`base.font-size-${size}`],
      reason: `Not documented. In a theme without the role \`${role}\`, the converter divides it by the size of the text to get the size of that role, and stops at anything but a number.`,
      forms: [LENGTH],
      onInvalid: { outcome: 'fails', onlyWith: `a theme without the role “${role}”` },
    };
  }),
  {
    settings: ['heading.font-size'],
    reason: 'Not documented. It counts for each level without a size, as in a theme that is based on no other.',
    forms: [{ kind: 'length', units: [...ABSOLUTE, 'em', 'rem', '%'] }],
  },
  {
    settings: ['abstract.title.line-height', 'sidebar.title.line-height', 'header.*.line-height', 'footer.*.line-height'],
    reason: 'The converter passes another line height for this text, so the value has no effect.',
    removed: true,
  },
  {
    settings: ['code.text-transform', 'conum.text-transform', 'codespan.line-height', 'codespan.font-kerning', 'codespan.text-transform', 'image.background-color', 'table.header-cell.font-kerning'],
    reason: 'The name is composed by the converter, but the value never reaches the page.',
    removed: true,
  },

  // Lengths that are documented as plain numbers, or with the wrong units.
  {
    settings: ['base.font-size', '*text-decoration-width', '*.border-offset', 'description-list.description-indent', 'code.line-gap', 'admonition.icon.<name>.size'],
    reason: 'Documented as a number, but every value is converted from absolute units when the theme is loaded.',
    forms: [LENGTH],
  },
  {
    settings: ['title-page.logo.top', 'title-page.title.top'],
    reason: 'Also accepts a share of the page height, which the table does not say.',
    forms: [{ kind: 'length', units: [...ABSOLUTE, '%', 'vh'] }],
  },
  {
    settings: ['image.width'],
    reason: 'Also accepts a share of the available width or of the page width.',
    forms: [{ kind: 'length', units: [...ABSOLUTE, '%', 'vw'] }],
  },
  {
    settings: ['table.caption.max-width'],
    reason: 'Also accepts a share of the available width.',
    forms: [
      { kind: 'choice', words: ['none', 'fit-content'] },
      { kind: 'length', units: [...ABSOLUTE, '%'] },
      { kind: 'text', syntax: 'fit-content' },
    ],
  },
  {
    settings: ['image.caption.max-width'],
    reason: 'Accepts a share of the available width. For a floating image, the converter asks how the value begins, which a number cannot answer.',
    forms: [
      { kind: 'choice', words: ['none', 'fit-content'] },
      { kind: 'length', units: ['%'], plain: { outcome: 'fails', onlyWith: 'a floating image' } },
      { kind: 'text', syntax: 'fit-content' },
    ],
  },
  {
    settings: ['admonition', 'code', 'example', 'sidebar', 'quote', 'verse', 'image', 'heading.h1-', 'heading.h2-', 'heading.h3-', 'heading.h4-', 'heading.h5-', 'heading.h6-'].map(
      (block) => (block.endsWith('-') ? `${block}border-width` : `${block}.border-width`),
    ),
    reason: 'A list of one or three widths stops the export; only two or four work.',
    forms: [{ kind: 'sides', of: LENGTH, order: EDGES, counts: [2, 4] }],
    onInvalid: { outcome: 'misrendered' },
  },
  {
    settings: ['header.border-width', 'footer.border-width'],
    reason: 'Any list of widths stops the export.',
    forms: [LENGTH],
  },
  {
    settings: ['section.indent'],
    reason: 'A list of one value stops the export.',
    forms: [{ kind: 'sides', of: LENGTH, order: ['left', 'right'], counts: [2] }],
    onInvalid: { outcome: 'ignored', uses: '0' },
  },

  // Colours.
  {
    settings: ['table.grid-color'],
    reason: 'A list is one colour for all lines, unless it has two values.',
    forms: [{ kind: 'sides', of: { kind: 'colour', transparent: true }, order: ['rows', 'columns'], counts: [1, 2], oneColour: true }],
  },
  {
    settings: [
      '*font-color',
      '*text-decoration-color',
      '*.caption.background-color',
      'caption.background-color',
      'code.highlight-background-color',
      'admonition.icon.<name>.stroke-color',
      ...['button', 'codespan', 'kbd', 'link', 'mark', 'role.<name>'].flatMap((name) => [`${name}.background-color`]),
      ...['button', 'codespan', 'kbd', 'role.<name>'].map((name) => `${name}.border-color`),
    ],
    reason: 'The documentation allows `transparent` everywhere, but here it stops the export.',
    forms: [{ kind: 'colour', transparent: false }],
  },

  // Words.
  {
    settings: ['*font-style'],
    reason: 'Documented with `normal_italic`, but that stops the export for the text of a block, as any unknown style does.',
    forms: [{ kind: 'choice', words: STYLES }],
    onInvalid: { outcome: 'fails' },
  },
  {
    settings: INLINE.map((name) => `${name}.font-style`),
    reason: 'Inside a line an unknown style is skipped, and `normal_italic` works.',
    forms: [{ kind: 'choice', words: [...STYLES, 'normal_italic'] }],
    onInvalid: { outcome: 'ignored' },
  },
  {
    settings: ['role.<name>.font-style'],
    reason: 'The default theme uses `normal_italic` for a role, and it works for words within a line. Only a whole paragraph with the role stops the export, which the description says.',
    forms: [{ kind: 'choice', words: [...STYLES, 'normal_italic'] }],
    onInvalid: { outcome: 'fails' },
  },
  {
    settings: ['abstract.first-line.font-style'],
    reason: 'It is added to the style of the abstract as one style, and `bold_italic` is none, so it is skipped like an unknown word.',
    forms: [{ kind: 'choice', words: ['normal', 'bold', 'italic', 'normal_italic'] }],
    onInvalid: { outcome: 'ignored' },
  },
  {
    settings: ['*text-align', '*.align'],
    reason: 'An unknown word stops the export.',
    onInvalid: { outcome: 'fails' },
  },
  {
    settings: ['caption.align', '*.caption.align'],
    reason: 'The converter accepts `inherit` for the caption of every block; the table names it only for images and tables. The text takes this alignment too when it has none of its own, so `justify` works.',
    forms: [{ kind: 'choice', words: ['left', 'center', 'right', 'justify', 'inherit'] }],
  },
  {
    settings: ['caption.text-align', '*.caption.text-align'],
    reason: 'The converter accepts `inherit` for the caption of every block; the table names it only for images and tables.',
    forms: [{ kind: 'choice', words: ['left', 'center', 'right', 'justify', 'inherit'] }],
  },
  {
    settings: ['table.align'],
    reason: 'An unknown word puts the table in the wrong place without a message.',
    onInvalid: { outcome: 'misrendered' },
  },
  {
    settings: ['title-page.logo.align'],
    reason: 'An unknown word is skipped, and the logo follows the text of the title page.',
    onInvalid: { outcome: 'ignored' },
  },
  {
    settings: ['table.border-style'],
    reason: 'Documented with `double`, which stops the export, as any unknown word does.',
    forms: [{ kind: 'sides', of: LINE, order: EDGES }],
    onInvalid: { outcome: 'fails' },
  },
  {
    settings: ['table.grid-style'],
    reason: 'An unknown word stops the export.',
    forms: [{ kind: 'sides', of: LINE, order: ['rows', 'columns'] }],
    onInvalid: { outcome: 'fails' },
  },
  {
    settings: ['table.head.border-bottom-style'],
    reason: 'Documented with `double`, which stops the export, as any unknown word does.',
    forms: [LINE],
    onInvalid: { outcome: 'fails' },
  },
  {
    settings: ['heading.chapter.break-before', 'heading.part.break-before'],
    reason: 'Every word except `always` means `auto`.',
    onInvalid: { outcome: 'ignored', uses: 'auto' },
  },
  {
    settings: ['page.size'],
    reason: 'An unknown size is skipped without a message.',
    onInvalid: { outcome: 'ignored', uses: 'A4' },
  },
  {
    settings: ['page.layout'],
    reason: 'An unknown word is skipped without a message.',
    onInvalid: { outcome: 'ignored', uses: 'portrait' },
  },
  {
    settings: ['page.mode'],
    reason: 'An unknown word is skipped without a message.',
    onInvalid: { outcome: 'ignored', uses: 'outline' },
  },
  {
    settings: ['page.numbering.start-at', 'running-content.start-at'],
    reason: 'An unknown word is skipped without a message.',
    onInvalid: { outcome: 'ignored', uses: 'body' },
  },
  {
    settings: ['*.text-transform', '*-text-transform', '*text-decoration'],
    reason: 'An unknown word leaves the text as it is.',
    onInvalid: { outcome: 'ignored', uses: 'none' },
  },
  {
    settings: ['*border-style', '*.column-rule-style'],
    reason: 'An unknown word draws a plain line.',
    onInvalid: { outcome: 'ignored', uses: 'solid' },
  },
  {
    settings: ['table.border-style', 'table.head.border-bottom-style'],
    reason: 'Tables are drawn by other code, which stops at an unknown word.',
    onInvalid: { outcome: 'fails' },
  },
  {
    settings: ['image.caption.end', 'table.caption.end', 'header.vertical-align', 'footer.vertical-align', 'header.image-vertical-align', 'footer.image-vertical-align', 'admonition.label.vertical-align'],
    reason: 'An unknown word puts the content in the wrong place, or leaves the caption out.',
    onInvalid: { outcome: 'misrendered' },
  },

  // Lengths and numbers whose wrong values do not stop the export.
  {
    settings: [
      '*font-size',
      '*text-decoration-width',
      'button.border-width',
      'codespan.border-width',
      'kbd.border-width',
      'role.<name>.border-width',
      'thematic-break.border-width',
      'header*.margin',
      'footer*.margin',
      'header*.content-margin',
      'footer*.content-margin',
      'header.margin',
      'footer.margin',
      'header.content-margin',
      'footer.content-margin',
      'header.height',
      'footer.height',
      'header.sectlevels',
      'footer.sectlevels',
      'page.margin',
      'page.margin-rotated',
      'image.width',
      'image.float-gap',
      'table.caption.max-width',
      'title-page.logo.top',
      'title-page.title.top',
      'block.anchor-top',
      'conum.glyphs',
      'toc.dot-leader.levels',
    ],
    reason: 'Text is read as the number it starts with, or 0, so the page comes out wrong without a message.',
    onInvalid: { outcome: 'misrendered' },
  },
  {
    settings: ['base.font-size-min', 'code.font-size-min'],
    reason: 'Text is read as the number it starts with, or 0, so nothing limits how small the text gets.',
    onInvalid: { outcome: 'ignored', uses: '0' },
  },
  {
    settings: ['heading.min-height-after'],
    reason: 'Anything but a number and `auto` counts as no minimum.',
    onInvalid: { outcome: 'ignored', uses: '0' },
  },
  {
    settings: ['base.hyphens'],
    reason: 'Documented as any language code, but a language without rules stops the export, and so does `EN` in capitals.',
    forms: [{ kind: 'flag' }, { kind: 'choice', words: LANGUAGES, anyCase: true, exactly: ['en'] }],
    onInvalid: { outcome: 'fails' },
  },
  {
    settings: ['image.border-radius'],
    reason: 'The frame of an image is drawn wrong where that of any other block stops the export.',
    onInvalid: { outcome: 'misrendered' },
  },
  {
    settings: ['base.font-size'],
    reason: 'The export calculates with it and stops at anything but a number. Without one, it stops only where a cell of a table is a document of its own.',
    onInvalid: { outcome: 'fails' },
    onEmpty: { outcome: 'fails', onlyWith: 'a table that has AsciiDoc cells' },
  },
  {
    settings: ['svg.fallback-font-family', 'svg.font-family'],
    reason: 'An unknown font is skipped.',
    onInvalid: { outcome: 'ignored' },
  },
  {
    settings: ['title-page.authors.content-name-only'],
    reason: 'Text that looks like a number stops the export unless it is in quotes.',
    forms: [{ kind: 'text', quoted: true }],
    onInvalid: { outcome: 'fails', onlyWith: 'an author without an address on the title page' },
  },
  {
    settings: ['title-page.authors.content-with-email'],
    reason: 'Text that looks like a number stops the export unless it is in quotes.',
    forms: [{ kind: 'text', quoted: true }],
    onInvalid: { outcome: 'fails', onlyWith: 'an author with an email address on the title page' },
  },
  {
    settings: ['title-page.authors.content-with-url'],
    reason: 'Text that looks like a number stops the export unless it is in quotes.',
    forms: [{ kind: 'text', quoted: true }],
    onInvalid: { outcome: 'fails', onlyWith: 'an author with a web address on the title page' },
  },
  {
    settings: ['title-page.authors.delimiter'],
    reason: 'Text that looks like a number stops the export unless it is in quotes.',
    forms: [{ kind: 'text', quoted: true }],
    onInvalid: { outcome: 'fails', onlyWith: 'authors on the title page' },
  },
  {
    settings: ['title-page.revision.delimiter'],
    reason: 'Text that looks like a number stops the export unless it is in quotes.',
    forms: [{ kind: 'text', quoted: true }],
    onInvalid: { outcome: 'fails', onlyWith: 'a version or a date on the title page' },
  },
  {
    settings: ['kbd.separator'],
    reason: 'Text that looks like a number stops the export unless it is in quotes.',
    forms: [{ kind: 'text', quoted: true }],
    onInvalid: { outcome: 'fails', onlyWith: 'a combination of keys' },
  },
  {
    settings: ['conum.glyphs'],
    reason: 'Text that looks like a number stops the export unless it is in quotes.',
    forms: [
      { kind: 'choice', words: ['circled', 'filled'] },
      { kind: 'text', syntax: 'glyphs', quoted: true },
    ],
    onInvalid: { outcome: 'fails' },
  },
  {
    settings: ['quotes'],
    reason: 'The converter fills in the marks that a list leaves out, and takes its own when there is no list.',
    onInvalid: { outcome: 'ignored' },
  },

  // Wrong values that are no words. Where a word is skipped or read as 0, these can still stop the export.
  {
    settings: [
      'page.initial-zoom',
      'abstract.first-line.font-style',
      ...['thematic-break', 'code', 'quote', 'verse', 'admonition', 'sidebar', 'example', 'header', 'footer'].map((block) => `${block}.border-style`),
      'heading.h*-border-style',
      '*.column-rule-style',
      '*.caption.end',
      'admonition.label.vertical-align',
      'table.align',
      'block.anchor-top',
      'header.height',
      'footer.height',
    ],
    reason: 'The converter works with the value as a word or a length without a check, even with `false`.',
    stopsAt: ['number', 'true', 'false', 'list', 'empty-list'],
  },
  {
    settings: ['page.layout', 'header.vertical-align', 'footer.vertical-align'],
    reason: 'The converter works with the value as a word without a check, but skips an empty list.',
    stopsAt: ['number', 'true', 'false', 'list'],
  },
  {
    settings: [
      'heading.font-style',
      'list.text-align',
      'admonition.label.text-align',
      'table.head.border-bottom-style',
      'image.align',
      'image.caption.max-width',
      'toc.font-style',
      'toc.dot-leader.font-style',
      'base.font-size',
    ],
    reason: 'For most settings `false` is the same as no value, but here it stops the export.',
    stopsAt: ['false'],
  },
  {
    settings: ['*.image', '*.background-image', 'page.background-image.*', 'page.foreground-image'],
    reason: 'The converter looks for a macro in it, which only a text can have.',
    stopsAt: ['number', 'true', 'list', 'empty-list'],
  },
  {
    settings: ['admonition.icon.<name>.image'],
    reason: 'Anything but a text is skipped.',
    stopsAt: [],
  },
  {
    settings: ['*font-size', 'table.caption.max-width', 'title-page.logo.top', 'title-page.title.top', 'header.sectlevels', 'footer.sectlevels'],
    reason: 'Only a text is read as the number it starts with.',
    stopsAt: ['true', 'list', 'empty-list'],
  },
  {
    settings: ['base.font-size'],
    reason: 'Here `false` stops the export too.',
    stopsAt: ['true', 'false', 'list', 'empty-list'],
  },
  {
    settings: ['page.margin', 'page.margin-rotated'],
    reason: 'Only in a list is every value read as a number.',
    stopsAt: ['true', 'false'],
  },
  {
    settings: ['heading.font-size'],
    reason: 'Every level has a size of its own, so the converter never works with this one.',
    stopsAt: [],
  },
  {
    settings: ['section.indent'],
    reason: 'The converter needs two values of a list.',
    stopsAt: ['true', 'list-of-one', 'empty-list'],
  },
  {
    settings: ['table.border-color'],
    reason: 'An empty list is taken for a colour.',
    stopsAt: ['empty-list'],
  },
  {
    settings: [...['header*', 'footer*', 'header', 'footer'].flatMap((area) => [`${area}.margin`, `${area}.content-margin`])],
    reason: 'Anything but a text and a list with values stops the export.',
    stopsAt: ['true', 'empty-list'],
  },
  {
    settings: ['code', 'admonition', 'sidebar', 'example'].map((block) => `${block}.border-width`),
    reason: 'Only a single text is read as a number.',
    stopsAt: ['true', 'list'],
  },
  {
    settings: ['quote.border-width', 'verse.border-width', 'heading.h*-border-width'],
    reason: 'Only a single text is read as a number, and `true` is skipped.',
    stopsAt: ['list'],
  },
  {
    settings: ['admonition.icon.<name>.name'],
    reason: 'The converter looks for an icon of this name, and stops without one.',
    onInvalid: { outcome: 'fails' },
  },
  {
    settings: ['font.fallbacks'],
    reason: 'A font that the catalogue lacks is skipped, and so is anything that is no list.',
    onInvalid: { outcome: 'ignored' },
  },

  // Where the documentation names another replacement than the one used.
  {
    settings: ['heading.font-style', 'toc.font-style', 'olist.marker.font-style', 'ulist.marker.font-style', 'toc.dot-leader.font-style', 'code.linenum-font-color', 'table.head.text-transform'],
    reason: 'The converter has a fixed value for these; the setting of the surrounding text does not count.',
    fallsBackTo: [],
  },
  {
    settings: ['title-page.title.line-height', 'title-page.subtitle.line-height'],
    reason: 'Documented as the line height of headings, but the converter takes that of the title page.',
    fallsBackTo: ['title-page.line-height'],
  },
  {
    settings: ['abstract.first-line.font-color'],
    reason: 'The first line looks like the rest of the abstract, not like the text of the document.',
    fallsBackTo: ['abstract.font-color'],
  },
  {
    settings: ['abstract.first-line.font-style'],
    reason: 'The first line looks like the rest of the abstract, not like the text of the document.',
    fallsBackTo: ['abstract.font-style'],
  },
  {
    settings: ['code.font-family', 'conum.font-family'],
    reason: 'The theme loader fills them in from the font of inline code, and with Courier when that has none.',
    fallsBackTo: ['codespan.font-family'],
  },
  {
    settings: ['abstract.title.font-family', 'sidebar.title.font-family'],
    reason: 'The theme loader fills them in from the font of headings.',
    fallsBackTo: ['heading.font-family'],
  },
  {
    settings: ['conum.font-color'],
    reason: 'A number has the colour of the code it stands in, and in the list below that of the list.',
    fallsBackTo: [],
    followsText: true,
  },
  ...(['font-size', 'font-style', 'font-kerning', 'line-height'] as const).map((property) => ({
    settings: [`conum.${property}`],
    reason: 'Read only in the list below the code, whose text is around the number.',
    fallsBackTo: [`callout-list.${property}`],
  })),
  {
    settings: ['caption.align'],
    reason: 'Without one, a caption is placed as text is aligned.',
    fallsBackTo: ['base.text-align'],
  },
  {
    settings: ['table.cell.line-height'],
    reason: 'The cells are inside the text of the table.',
    fallsBackTo: ['table.line-height'],
  },
  {
    settings: ['table.header-cell.line-height'],
    reason: 'A header cell in a column does not take the line height of the other cells, as the row of the head does.',
    fallsBackTo: ['table.head.line-height', 'table.line-height'],
  },
  {
    settings: ['table.head.border-bottom-color'],
    reason: 'Documented as the colour of the border, but the converter takes that of the lines between rows.',
    fallsBackTo: ['table.grid-color'],
  },
  {
    settings: ['table.head.border-bottom-style'],
    reason: 'Not documented: the converter takes the style of the lines between rows.',
    fallsBackTo: ['table.grid-style'],
  },

  // Settings that win over a more general one without being its replacement.
  {
    settings: ['page.margin-inner', 'page.margin-outer'],
    reason: 'Read only for a printing press, where they replace the left and right margins.',
    overrides: [{ key: 'page.margin', when: 'prepress' }],
  },
  {
    settings: ['page.background-image.recto', 'page.background-image.verso'],
    reason: 'The general picture is used on the pages of a side that has none of its own.',
    fallsBackTo: ['page.background-image'],
  },
  {
    settings: ['thematic-break.padding'],
    reason: 'The older `margin-top` is read only when there is no padding, and the default theme sets one.',
    overrides: [{ key: 'thematic-break.margin-top', when: 'always' }],
  },
  {
    settings: ['quote.border-left-width'],
    reason: 'While it is more than 0, only the left line is drawn.',
    overrides: [{ key: 'quote.border-width', when: 'always' }],
  },
  {
    settings: ['verse.border-left-width'],
    reason: 'While it is more than 0, only the left line is drawn.',
    overrides: [{ key: 'verse.border-width', when: 'always' }],
  },
];
