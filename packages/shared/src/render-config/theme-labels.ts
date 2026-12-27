/**
 * @file The plain names of theme settings: which part of the document each belongs to, what it is
 * called there, and what its words are called.
 *
 * Nine hundred settings are a few dozen places (`sidebar.title.`, `table.head.`) times a few dozen
 * properties (`font-color`, `padding`), so the names are composed from those two lists. A setting whose
 * composed name would be wrong or unclear has its own in {@link NAMES}. The order of the lists is the
 * order the settings are shown in.
 */

import type { SettingGroup, SettingGroupId } from './setting-fact';

const LEVELS = [1, 2, 3, 4, 5, 6];
/** The two kinds of page that a header or footer differs between, then what they share. */
const SIDES = ['Right-hand pages', 'Left-hand pages', 'Style'] as const;

/** The parts of a document, in the order they are shown. */
export const SETTING_GROUPS: readonly SettingGroup[] = [
  { id: 'page', label: 'Page' },
  { id: 'text', label: 'Text' },
  { id: 'headings', label: 'Headings', parts: ['All levels', ...LEVELS.map((level) => `Level ${level}`), 'Chapters and parts'] },
  { id: 'abstract', label: 'Abstract', parts: ['Whole abstract', 'First line', 'Title'] },
  { id: 'links', label: 'Links' },
  { id: 'inline', label: 'Inline text', parts: ['Code', 'Highlight', 'Keys', 'Buttons', 'Menus'] },
  { id: 'lists', label: 'Lists', parts: ['All lists', 'Bullets', 'Numbers', 'Checklists', 'Description lists'] },
  { id: 'code', label: 'Code', parts: ['Whole block', 'Callout numbers', 'Explanations', 'Caption'] },
  { id: 'quotes', label: 'Quotes', parts: ['Whole quote', 'Source', 'Caption'] },
  { id: 'verses', label: 'Verses', parts: ['Whole verse', 'Source', 'Caption'] },
  { id: 'admonitions', label: 'Admonitions', parts: ['Every kind', 'Labels', 'One kind'] },
  { id: 'sidebars', label: 'Sidebars', parts: ['Whole sidebar', 'Title'] },
  { id: 'examples', label: 'Examples' },
  { id: 'tables', label: 'Tables', parts: ['Whole table', 'Heading row', 'Body rows', 'Footer row'] },
  { id: 'images', label: 'Images and captions' },
  { id: 'title-page', label: 'Title page', parts: ['Whole page', 'Title', 'Subtitle', 'Authors', 'Revision'] },
  { id: 'contents', label: 'Contents', parts: ['All levels', ...LEVELS.map((level) => `Level ${level}`), 'Title', 'Dots'] },
  { id: 'running-content', label: 'Header and footer', parts: ['Header', 'Footer'], sides: SIDES },
  { id: 'footnotes', label: 'Footnotes' },
  { id: 'index', label: 'Index' },
  { id: 'fonts', label: 'Fonts' },
  { id: 'roles', label: 'Roles' },
  { id: 'extensions', label: 'Extensions' },
];

/** Where a run of settings belongs, and how its names and sentences speak of it. */
export interface SettingPlace {
  /** What the names of its settings start with. */
  readonly prefix: string;
  /** The part of the document. */
  readonly group: SettingGroupId;
  /** Which of the group's parts. */
  readonly part?: string;
  /** Which of the group's sides. */
  readonly side?: string;
  /** Put before a name, in groups that hold several kinds of things: "Sidebar" gives "Sidebar colour". */
  readonly subject?: string;
  /** The heading above its settings, instead of the one of each property. */
  readonly section?: string;
  /** How a sentence speaks of it, as in "The colour of {the text in sidebars}". */
  readonly text: string;
}

/** The captions of one kind of block. */
const captions = (prefix: string, group: SettingGroupId, of: string, part?: string): SettingPlace => ({
  prefix: `${prefix}.caption.`,
  group,
  ...(part ? { part } : {}),
  subject: 'Caption',
  section: 'Captions',
  text: `the captions of ${of}s`,
});

const COLUMNS = [
  ['left', 'Left'],
  ['center', 'Centre'],
  ['right', 'Right'],
] as const;

/** The places of a header or a footer. */
const runningContent = (area: 'header' | 'footer', part: string): readonly SettingPlace[] => [
  ...(['recto', 'verso'] as const).flatMap((side, index) => [
    ...COLUMNS.map(([column, subject]): SettingPlace => {
      const text = `the ${subject.toLowerCase()} part of the ${area} on ${SIDES[index].toLowerCase()}`;
      return { prefix: `${area}.${side}.${column}.`, group: 'running-content', part, side: SIDES[index], subject, section: `${subject} part`, text };
    }),
    { prefix: `${area}.${side}.`, group: 'running-content', part, side: SIDES[index], text: `the ${area} on ${SIDES[index].toLowerCase()}` } satisfies SettingPlace,
  ]),
  { prefix: `${area}.`, group: 'running-content', part, side: 'Style', text: `the ${area}` },
];

/** Every place, in the order they are shown. The longest prefix that fits a setting is its place. */
export const SETTING_PLACES: readonly SettingPlace[] = [
  { prefix: 'page.', group: 'page', text: 'pages' },
  { prefix: 'cover.', group: 'page', section: 'Cover', text: 'the cover' },
  { prefix: 'section.', group: 'page', text: 'sections' },

  { prefix: 'base.', group: 'text', text: 'all text that has no other setting' },
  { prefix: 'prose.', group: 'text', text: 'paragraphs' },
  { prefix: 'block.', group: 'text', text: 'blocks' },
  { prefix: 'thematic-break.', group: 'text', subject: 'Dividing line', section: 'Dividing lines', text: 'a dividing line' },

  { prefix: 'heading.', group: 'headings', part: 'All levels', text: 'headings' },
  ...LEVELS.map((level): SettingPlace => ({ prefix: `heading.h${level}-`, group: 'headings', part: `Level ${level}`, text: `level ${level} headings` })),
  { prefix: 'heading.chapter.', group: 'headings', part: 'Chapters and parts', text: 'chapters' },
  { prefix: 'heading.part.', group: 'headings', part: 'Chapters and parts', text: 'parts' },

  { prefix: 'abstract.', group: 'abstract', part: 'Whole abstract', text: 'an abstract' },
  { prefix: 'abstract.first-line.', group: 'abstract', part: 'First line', text: 'the first line of an abstract' },
  { prefix: 'abstract.title.', group: 'abstract', part: 'Title', text: 'the title of an abstract' },

  { prefix: 'link.', group: 'links', text: 'links' },
  { prefix: 'codespan.', group: 'inline', part: 'Code', text: 'code inside a sentence' },
  { prefix: 'mark.', group: 'inline', part: 'Highlight', text: 'highlighted text' },
  { prefix: 'kbd.', group: 'inline', part: 'Keys', text: 'keyboard keys' },
  { prefix: 'button.', group: 'inline', part: 'Buttons', text: 'the names of buttons' },
  { prefix: 'menu.', group: 'inline', part: 'Menus', text: 'the names of menus' },

  { prefix: 'list.', group: 'lists', part: 'All lists', text: 'lists' },
  captions('list', 'lists', 'list', 'All lists'),
  { prefix: 'ulist.marker.', group: 'lists', part: 'Bullets', text: 'bullets' },
  ...(
    [
      ['disc', 'Bullets', 'Filled bullet', 'the filled bullet of the first level'],
      ['circle', 'Bullets', 'Open bullet', 'the open bullet of the second level'],
      ['square', 'Bullets', 'Square bullet', 'the square bullet of the third level'],
      ['checked', 'Checklists', 'Ticked box', 'the box of an item that is done'],
      ['unchecked', 'Checklists', 'Empty box', 'the box of an item that is not done'],
    ] as const
  ).map(([type, part, subject, text]): SettingPlace => ({ prefix: `ulist.marker.${type}.`, group: 'lists', part, subject, section: subject, text })),
  { prefix: 'olist.marker.', group: 'lists', part: 'Numbers', text: 'the numbers of a list' },
  { prefix: 'description-list.term-', group: 'lists', part: 'Description lists', subject: 'Term', section: 'Terms', text: 'the terms of a description list' },
  { prefix: 'description-list.', group: 'lists', part: 'Description lists', text: 'description lists' },
  captions('description-list', 'lists', 'description list', 'Description lists'),

  { prefix: 'code.', group: 'code', part: 'Whole block', text: 'code blocks' },
  { prefix: 'conum.', group: 'code', part: 'Callout numbers', text: 'callout numbers' },
  { prefix: 'callout-list.', group: 'code', part: 'Explanations', text: 'the list that explains the callout numbers' },
  { prefix: 'code.caption.', group: 'code', part: 'Caption', text: 'the captions of code blocks' },

  ...(
    [
      ['quote', 'quotes'],
      ['verse', 'verses'],
    ] as const
  ).flatMap(([block, group]): readonly SettingPlace[] => [
    { prefix: `${block}.`, group, part: `Whole ${block}`, text: `${block}s` },
    { prefix: `${block}.cite.`, group, part: 'Source', text: `the source under a ${block}` },
    { prefix: `${block}.caption.`, group, part: 'Caption', text: `the captions of ${block}s` },
  ]),

  { prefix: 'admonition.', group: 'admonitions', part: 'Every kind', text: 'admonitions' },
  captions('admonition', 'admonitions', 'admonition', 'Every kind'),
  { prefix: 'admonition.label.', group: 'admonitions', part: 'Labels', text: 'the labels of admonitions' },
  { prefix: 'admonition.label.<name>.', group: 'admonitions', part: 'One kind', subject: 'Label', section: 'Label', text: 'the label of this kind of admonition' },
  { prefix: 'admonition.icon.<name>.', group: 'admonitions', part: 'One kind', subject: 'Icon', section: 'Icon', text: 'the icon of this kind of admonition' },

  { prefix: 'sidebar.', group: 'sidebars', part: 'Whole sidebar', text: 'sidebars' },
  { prefix: 'sidebar.title.', group: 'sidebars', part: 'Title', text: 'the titles of sidebars' },
  { prefix: 'example.', group: 'examples', text: 'examples' },
  captions('example', 'examples', 'example'),

  { prefix: 'table.', group: 'tables', part: 'Whole table', text: 'tables' },
  { prefix: 'table.cell.', group: 'tables', part: 'Whole table', text: 'the cells of a table' },
  { prefix: 'table.asciidoc-cell.', group: 'tables', part: 'Whole table', text: 'cells with AsciiDoc content' },
  captions('table', 'tables', 'table', 'Whole table'),
  { prefix: 'table.head.', group: 'tables', part: 'Heading row', text: 'the heading row' },
  { prefix: 'table.header-cell.', group: 'tables', part: 'Heading row', subject: 'Heading column', section: 'Heading column', text: 'the cells of a heading column' },
  { prefix: 'table.body.', group: 'tables', part: 'Body rows', text: 'the body rows' },
  { prefix: 'table.foot.', group: 'tables', part: 'Footer row', text: 'the footer row' },

  { prefix: 'image.', group: 'images', subject: 'Image', section: 'Images', text: 'images' },
  { prefix: 'image.alt.', group: 'images', subject: 'Missing image text', section: 'Missing images', text: 'the text shown for a missing image' },
  captions('image', 'images', 'image'),
  { prefix: 'caption.', group: 'images', subject: 'All captions', section: 'All captions', text: 'the captions of every kind of block' },
  { prefix: 'svg.', group: 'images', section: 'Drawings', text: 'the text in a drawing' },

  { prefix: 'title-page.', group: 'title-page', part: 'Whole page', text: 'the title page' },
  { prefix: 'title-page.logo.', group: 'title-page', part: 'Whole page', subject: 'Logo', section: 'Logo', text: 'the logo' },
  { prefix: 'title-page.title.', group: 'title-page', part: 'Title', text: 'the title' },
  { prefix: 'title-page.subtitle.', group: 'title-page', part: 'Subtitle', text: 'the subtitle' },
  { prefix: 'title-page.authors.', group: 'title-page', part: 'Authors', text: 'the authors' },
  { prefix: 'title-page.revision.', group: 'title-page', part: 'Revision', text: 'the revision line' },

  { prefix: 'toc.', group: 'contents', part: 'All levels', text: 'the table of contents' },
  ...LEVELS.map((level): SettingPlace => ({ prefix: `toc.h${level}-`, group: 'contents', part: `Level ${level}`, text: `level ${level} headings in the table of contents` })),
  { prefix: 'toc.title.', group: 'contents', part: 'Title', text: 'the title of the table of contents' },
  { prefix: 'toc.dot-leader.', group: 'contents', part: 'Dots', text: 'the dots before the page numbers' },

  ...runningContent('header', 'Header'),
  ...runningContent('footer', 'Footer'),

  { prefix: 'footnotes.', group: 'footnotes', text: 'footnotes' },
  captions('footnotes', 'footnotes', 'footnote'),
  { prefix: 'index.', group: 'index', text: 'the index' },

  { prefix: 'font.', group: 'fonts', text: 'fonts' },
  { prefix: 'role.<name>.', group: 'roles', text: 'text with this role' },
];

/** What a property is called, and the small heading it stands under. */
export interface PropertyName {
  /** What the names of the settings end in. */
  readonly property: string;
  /** What members read. */
  readonly label: string;
  /** The small heading. */
  readonly section: string;
}

const under = (section: string, names: Readonly<Record<string, string>>): readonly PropertyName[] =>
  Object.entries(names).map(([property, label]) => ({ property, label, section }));

/** Every property that several places share, in the order they are shown. */
export const PROPERTY_NAMES: readonly PropertyName[] = [
  ...under('Content', { content: 'Content', image: 'Picture', display: 'Shown' }),
  ...under('Text', {
    'font-size': 'Size',
    'font-color': 'Colour',
    'font-family': 'Font',
    'font-style': 'Style',
    'text-align': 'Alignment',
    'line-height': 'Line spacing',
    'text-transform': 'Letter case',
    'font-kerning': 'Kerning',
    'font-size-min': 'Smallest size',
  }),
  ...under('Line under or through the text', { 'text-decoration': 'Line', 'text-decoration-color': 'Line colour', 'text-decoration-width': 'Line width' }),
  ...under('Position', { align: 'Position', 'vertical-align': 'Height in the space', top: 'Distance from the top', width: 'Width', height: 'Height' }),
  ...under('Background', { 'background-color': 'Background', 'background-image': 'Background picture' }),
  ...under('Border', {
    'border-color': 'Border colour',
    'border-width': 'Border width',
    'border-left-width': 'Left line width',
    'border-style': 'Border style',
    'border-radius': 'Corner radius',
    'border-offset': 'Extra space',
  }),
  ...under('Space', {
    padding: 'Inner space',
    margin: 'Margins',
    'margin-top': 'Space above',
    'margin-bottom': 'Space below',
    'margin-left': 'Space to the left',
    'margin-right': 'Space to the right',
    'margin-page-top': 'Space above at the top of a page',
    'margin-inside': 'Space to the block',
    'margin-outside': 'Space to the text around it',
    'item-spacing': 'Space between items',
    columns: 'Columns',
    'column-gap': 'Space between columns',
  }),
  ...under('Dividing line', {
    'column-rule-color': 'Dividing line colour',
    'column-rule-width': 'Dividing line width',
    'column-rule-style': 'Dividing line style',
    'column-rule-spacing': 'Space around dividing lines',
  }),
  ...under('Position', { end: 'Side of the block', 'max-width': 'Greatest width' }),
];

/** The names of settings that cannot be composed, or would be unclear. */
export const NAMES: Readonly<Record<string, { readonly label: string; readonly section?: string; readonly group?: SettingGroupId }>> = {
  extends: { label: 'Based on', section: 'Theme', group: 'page' },
  'page.size': { label: 'Size', section: 'Paper' },
  'page.layout': { label: 'Orientation', section: 'Paper' },
  'page.margin-inner': { label: 'Inner margin for print', section: 'Space' },
  'page.margin-outer': { label: 'Outer margin for print', section: 'Space' },
  'page.margin-rotated': { label: 'Margins of turned pages', section: 'Space' },
  'page.background-image.recto': { label: 'Background picture of right-hand pages', section: 'Background' },
  'page.background-image.verso': { label: 'Background picture of left-hand pages', section: 'Background' },
  'page.foreground-image': { label: 'Picture over the page', section: 'Background' },
  'page.numbering.start-at': { label: 'First page with number 1', section: 'Page numbers' },
  'page.initial-zoom': { label: 'Zoom when opened', section: 'In a PDF reader' },
  'page.mode': { label: 'View when opened', section: 'In a PDF reader' },
  'cover.front.image': { label: 'Front cover' },
  'cover.back.image': { label: 'Back cover' },
  'section.indent': { label: 'Indent of text under headings', section: 'Space' },
  'horizontal-rhythm': { label: 'Unit for space to the side', section: 'Used in calculations', group: 'text' },
  'vertical-rhythm': { label: 'Unit for space above and below', section: 'Used in calculations', group: 'text' },
  'base.line-height-length': { label: 'Height of one line', section: 'Used in calculations' },
  'base.font-size-large': { label: 'Large size', section: 'Used in calculations' },
  'base.font-size-small': { label: 'Small size', section: 'Used in calculations' },
  'base.border-color': { label: 'Colour of borders and lines', section: 'Border' },
  'base.border-width': { label: 'Width of borders', section: 'Used in calculations' },
  'base.border-radius': { label: 'Radius of corners', section: 'Used in calculations' },
  'base.hyphens': { label: 'Hyphenation', section: 'Text' },
  quotes: { label: 'Quotation marks', section: 'Text', group: 'text' },
  'prose.margin-bottom': { label: 'Space after a paragraph', section: 'Paragraphs' },
  'prose.margin-inner': { label: 'Space between paragraphs', section: 'Paragraphs' },
  'prose.text-indent': { label: 'First line indent', section: 'Paragraphs' },
  'prose.text-indent-inner': { label: 'First line indent of following paragraphs', section: 'Paragraphs' },
  'block.margin-bottom': { label: 'Space after a block', section: 'Space' },
  'block.anchor-top': { label: 'Space above the target of a link', section: 'Space' },
  'thematic-break.border-color': { label: 'Dividing line colour' },
  'thematic-break.border-width': { label: 'Dividing line width' },
  'thematic-break.border-style': { label: 'Dividing line style' },
  'thematic-break.padding': { label: 'Space around a dividing line' },
  'thematic-break.margin-top': { label: 'Space above a dividing line' },
  'heading.min-height-after': { label: 'Space needed after a heading', section: 'Space' },
  'heading.chapter.break-before': { label: 'Start chapters on a new page', section: 'Page breaks' },
  'heading.part.break-before': { label: 'Start parts on a new page', section: 'Page breaks' },
  'heading.part.break-after': { label: 'New page after the title of a part', section: 'Page breaks' },
  'mark.background-color': { label: 'Highlight colour' },
  'mark.font-color': { label: 'Text colour' },
  'mark.font-style': { label: 'Text style' },
  'kbd.separator': { label: 'Sign between keys', section: 'Content' },
  'menu.caret-content': { label: 'Sign between menu entries', section: 'Content' },
  'list.indent': { label: 'Indent', section: 'Space' },
  'list.item-spacing': { label: 'Space between items', section: 'Space' },
  'list.marker-font-color': { label: 'Colour of bullets and numbers', section: 'Text' },
  'description-list.term-spacing': { label: 'Space after a term', section: 'Space' },
  'description-list.description-indent': { label: 'Description indent', section: 'Space' },
  'code.line-gap': { label: 'Gap between coloured lines', section: 'Space' },
  'code.highlight-background-color': { label: 'Highlighted line background', section: 'Background' },
  'code.linenum-font-color': { label: 'Line number colour', section: 'Text' },
  'conum.glyphs': { label: 'Look', section: 'Content' },
  'callout-list.marker-font-color': { label: 'Number colour', section: 'Text' },
  'callout-list.margin-top-after-code': { label: 'Space under the code', section: 'Space' },
  'quote.border-left-width': { label: 'Line width', section: 'Border' },
  'verse.border-left-width': { label: 'Line width', section: 'Border' },
  'admonition.label.min-width': { label: 'Smallest width', section: 'Position' },
  'admonition.icon.<name>.name': { label: 'Icon' },
  'admonition.icon.<name>.image': { label: 'Own picture' },
  'admonition.icon.<name>.stroke-color': { label: 'Icon colour' },
  'admonition.icon.<name>.size': { label: 'Icon size' },
  'table.cell.padding': { label: 'Space inside cells', section: 'Space' },
  'table.cell.line-height': { label: 'Line spacing in cells', section: 'Text' },
  'table.asciidoc-cell.style': { label: 'Text in AsciiDoc cells', section: 'Text' },
  'table.grid-color': { label: 'Inner line colour', section: 'Lines between cells' },
  'table.grid-width': { label: 'Inner line width', section: 'Lines between cells' },
  'table.grid-style': { label: 'Inner line style', section: 'Lines between cells' },
  'table.head.cell-padding': { label: 'Space inside cells', section: 'Space' },
  'table.head.border-bottom-color': { label: 'Colour of the line under the row', section: 'Border' },
  'table.head.border-bottom-width': { label: 'Width of the line under the row', section: 'Border' },
  'table.head.border-bottom-style': { label: 'Style of the line under the row', section: 'Border' },
  'table.body.stripe-background-color': { label: 'Stripe colour', section: 'Background' },
  'image.border-fit': { label: 'Border goes around' },
  'image.float-gap': { label: 'Space beside an image in the text' },
  'image.alt.content': { label: 'Missing image text' },
  'caption.align': { label: 'All captions: position' },
  'caption.end': { label: 'All captions: side of the block' },
  'svg.font-family': { label: 'Drawing font' },
  'svg.fallback-font-family': { label: 'Drawing replacement font' },
  'title-page': { label: 'Title page', section: 'Page', group: 'title-page' },
  'title-page.authors.delimiter': { label: 'Sign between authors', section: 'Content' },
  'title-page.authors.content-name-only': { label: 'Content for a name alone', section: 'Content' },
  'title-page.authors.content-with-email': { label: 'Content with an email address', section: 'Content' },
  'title-page.authors.content-with-url': { label: 'Content with a web address', section: 'Content' },
  'title-page.revision.delimiter': { label: 'Sign between number and date', section: 'Content' },
  'toc.indent': { label: 'Indent for each level', section: 'Space' },
  'toc.hanging-indent': { label: 'Indent of further lines', section: 'Space' },
  'toc.break-after': { label: 'New page after the contents', section: 'Space' },
  'toc.dot-leader.content': { label: 'Characters', section: 'Content' },
  'toc.dot-leader.levels': { label: 'Levels with dots', section: 'Content' },
  'running-content.start-at': { label: 'First page with a header and footer', section: 'Pages', group: 'running-content' },
  ...Object.fromEntries(
    ['header', 'footer'].flatMap((area) => [
      [`${area}.columns`, { label: 'Widths of the three parts', section: 'Position' }],
      [`${area}.recto.columns`, { label: 'Widths of the three parts', section: 'Position' }],
      [`${area}.verso.columns`, { label: 'Widths of the three parts', section: 'Position' }],
      [`${area}.content-margin`, { label: 'Margins of the text', section: 'Space' }],
      [`${area}.recto.content-margin`, { label: 'Margins of the text', section: 'Space' }],
      [`${area}.verso.content-margin`, { label: 'Margins of the text', section: 'Space' }],
      [`${area}.image-vertical-align`, { label: 'Height of pictures in the space', section: 'Position' }],
      [`${area}.sectlevels`, { label: 'Heading levels it can name', section: 'Content' }],
      [`${area}.title-style`, { label: 'Way titles are written', section: 'Content' }],
      ...['recto', 'verso'].flatMap((side) => COLUMNS.map(([column, label]) => [`${area}.${side}.${column}.content`, { label }])),
    ]),
  ),
  'footnotes.margin-top': { label: 'Space above the footnotes' },
  'footnotes.item-spacing': { label: 'Space between footnotes' },
  'font.catalog': { label: 'Fonts of this theme', section: 'Fonts' },
  'font.fallbacks': { label: 'Fonts for missing characters', section: 'Fonts' },
};

/** The settings shown before "More settings" is opened. */
export const COMMON_SETTINGS: ReadonlySet<string> = new Set([
  ...['size', 'layout', 'margin'].map((name) => `page.${name}`),
  ...['font-family', 'font-size', 'font-color', 'text-align', 'line-height'].map((name) => `base.${name}`),
  ...['heading.', ...LEVELS.map((level) => `heading.h${level}-`)].flatMap((prefix) => ['font-color', 'font-family', 'font-style'].map((name) => prefix + name)),
  ...LEVELS.map((level) => `heading.h${level}-font-size`),
  'heading.chapter.break-before',
  'heading.part.break-before',
  'abstract.font-size', 'abstract.font-color', 'abstract.font-style', 'abstract.first-line.font-style', 'abstract.title.font-size', 'abstract.title.font-color',
  'link.font-color', 'link.text-decoration', 'codespan.font-color', 'codespan.background-color', 'mark.background-color',
  ...['kbd', 'button'].flatMap((name) => [`${name}.font-color`, `${name}.background-color`, `${name}.border-color`]),
  'menu.font-color', 'menu.font-style',
  'list.indent', 'list.item-spacing', 'list.marker-font-color',
  'ulist.marker.font-size', 'ulist.marker.font-color', 'olist.marker.font-color', 'olist.marker.font-style',
  ...['checked', 'unchecked'].flatMap((box) => [`ulist.marker.${box}.content`, `ulist.marker.${box}.font-color`]),
  'description-list.term-font-color', 'description-list.term-font-style', 'description-list.description-indent',
  'code.font-family', 'code.font-size', 'code.background-color', 'code.border-color',
  'conum.font-color', 'conum.glyphs', 'callout-list.font-size', 'callout-list.font-color',
  ...['quote', 'verse'].flatMap((block) => ['border-color', 'border-left-width', 'font-size', 'font-color', 'cite.font-size', 'cite.font-color'].map((name) => `${block}.${name}`)),
  ...['code', 'quote', 'verse'].flatMap((block) => ['font-size', 'font-color', 'font-style'].map((name) => `${block}.caption.${name}`)),
  'admonition.background-color', 'admonition.column-rule-color', 'admonition.font-color',
  'admonition.label.font-color', 'admonition.label.font-style', 'admonition.label.text-transform',
  'admonition.icon.<name>.name', 'admonition.icon.<name>.stroke-color', 'admonition.label.<name>.font-color',
  ...['sidebar', 'example'].flatMap((block) => [`${block}.background-color`, `${block}.border-color`]),
  'sidebar.title.font-size', 'sidebar.title.font-color',
  'table.border-color', 'table.border-width', 'table.font-size', 'table.cell.padding',
  ...['table.head', 'table.foot'].flatMap((row) => [`${row}.background-color`, `${row}.font-color`, `${row}.font-style`]),
  'table.body.background-color', 'table.body.stripe-background-color',
  'image.align', 'caption.font-size', 'caption.font-color', 'caption.font-style',
  'title-page.background-color', 'title-page.text-align', 'title-page.logo.image',
  ...['title', 'subtitle', 'authors', 'revision'].flatMap((part) => [`title-page.${part}.font-size`, `title-page.${part}.font-color`]),
  'toc.indent', 'toc.font-size', 'toc.font-color', 'toc.title.font-size', 'toc.title.font-color', 'toc.dot-leader.content', 'toc.dot-leader.font-color',
  ...LEVELS.flatMap((level) => [`toc.h${level}-font-size`, `toc.h${level}-font-color`, `toc.h${level}-font-style`]),
  ...['header', 'footer'].flatMap((area) => [
    ...['recto', 'verso'].flatMap((side) => COLUMNS.map(([column]) => `${area}.${side}.${column}.content`)),
    ...['height', 'font-size', 'font-color'].map((name) => `${area}.${name}`),
  ]),
  'footnotes.font-size', 'index.columns', 'font.catalog',
  ...['font-color', 'background-color', 'font-style', 'font-size'].map((name) => `role.<name>.${name}`),
]);

/** The order words are shown in, for those that have one: the usual ones first, and sides from left to right. */
const WORD_ORDER = [
  'A4', 'A5', 'A3', 'LETTER', 'LEGAL',
  'portrait', 'landscape', 'normal', 'bold', 'italic', 'bold_italic', 'normal_italic',
  'none', 'underline', 'line-through', 'solid', 'dashed', 'dotted', 'double',
  'uppercase', 'lowercase', 'capitalize', 'smallcaps',
  'left', 'center', 'right', 'justify', 'top', 'middle', 'bottom', 'inherit',
];

const wordPlace = (word: string): number => (WORD_ORDER.includes(word) ? WORD_ORDER.indexOf(word) : WORD_ORDER.length);

/**
 * Puts the words of a setting in the order they are shown in.
 *
 * @param words - The words, in any order.
 * @returns The same words. Those without a known place keep their order, after the others.
 */
export function orderWords(words: readonly string[]): readonly string[] {
  return words.toSorted((a, b) => wordPlace(a) - wordPlace(b));
}

/** What a word of a setting is called, where it means the same everywhere. */
const WORDS: Readonly<Record<string, string>> = {
  bold_italic: 'Bold italic',
  normal_italic: 'Italic, not bold',
  uppercase: 'Capitals',
  lowercase: 'Small letters',
  capitalize: 'Capital first letters',
  smallcaps: 'Small capitals',
  center: 'Centre',
  justify: 'Justified',
  'line-through': 'Strikethrough',
  inherit: 'Same as the block',
  auto: 'Automatic',
  toc: 'Contents',
  'after-toc': 'After the contents',
  title: 'Title page',
  body: 'First chapter',
  cover: 'Front cover',
  circled: 'Number in a circle',
  filled: 'Number in a filled circle',
};
/** What a word is called for certain settings only. The first pattern that fits decides. */
const WORDS_OF: readonly (readonly [settings: RegExp, words: Readonly<Record<string, string>>])[] = [
  [/font-kerning$/, { normal: 'On', none: 'Off' }],
  [/text-transform$/, { none: 'As written' }],
  [/\.display$/, { none: 'Hidden' }],
  [/break-(before|after)$/, { always: 'Always', auto: 'Only when needed', avoid: 'Never' }],
  [/^heading\.min-height-after$/, { auto: 'As much as the next block needs' }],
  [/^footnotes\.margin-top$/, { auto: 'At the bottom of the page' }],
  [/max-width$/, { none: 'No limit', 'fit-content': 'As wide as the block' }],
  [/^image\.border-fit$/, { content: 'The image', auto: 'The full width' }],
  [/^page\.initial-zoom$/, { Fit: 'Whole page', FitH: 'Page width', FitV: 'Page height' }],
  [
    /^page\.mode$/,
    {
      outline: 'With bookmarks',
      none: 'Page only',
      thumbs: 'With small pages',
      fullscreen: 'Full screen',
      'fullscreen outline': 'Full screen, then bookmarks',
      'fullscreen none': 'Full screen, then page only',
      'fullscreen thumbs': 'Full screen, then small pages',
    },
  ],
  [/title-style$/, { document: 'As in the document', toc: 'As in the contents', basic: 'Without number or label' }],
  [/^table\.asciidoc-cell\.style$/, { inherit: 'Same as other cells', initial: 'Same as the document' }],
  [
    /^base\.hyphens$/,
    {
      en: 'English',
      en_us: 'English (United States)',
      en_uk: 'English (United Kingdom)',
      ca: 'Catalan',
      cs: 'Czech',
      da: 'Danish',
      de: 'German',
      de1: 'German (new spelling)',
      de2: 'German (old spelling)',
      es: 'Spanish',
      et: 'Estonian',
      eu: 'Basque',
      fi: 'Finnish',
      fr: 'French',
      ga: 'Irish',
      hsb: 'Upper Sorbian',
      hu: 'Hungarian',
      hu1: 'Hungarian (hu1)',
      ia: 'Interlingua',
      id: 'Indonesian',
      is: 'Icelandic',
      it: 'Italian',
      la: 'Latin',
      lt: 'Lithuanian',
      mn: 'Mongolian',
      ms: 'Malay',
      nl: 'Dutch',
      no: 'Norwegian',
      pl: 'Polish',
      pt: 'Portuguese',
      ru: 'Russian',
      sv: 'Swedish',
    },
  ],
  [/^toc\.dot-leader\.levels$/, { all: 'All levels', none: 'No levels' }],
];

/**
 * The plain name of a word that a setting accepts.
 *
 * @param key - Dotted name of the setting, since a word such as `none` means something else for each.
 * @param word - The word as written in a theme.
 * @returns The name to show.
 */
export function wordLabel(key: string, word: string): string {
  const own = WORDS_OF.find(([settings, words]) => settings.test(key) && Object.hasOwn(words, word));
  if (own) return own[1][word];
  if (Object.hasOwn(WORDS, word)) return WORDS[word];
  return /^[A-Z]{5,}$/.test(word) || /^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word;
}

/** Where a setting is shown and what it is called there. */
export interface SettingName {
  /** The part of the document. */
  readonly group: SettingGroupId;
  /** Which of the group's parts. */
  readonly part?: string;
  /** Which of the group's sides. */
  readonly side?: string;
  /** The small heading it stands under. */
  readonly section: string;
  /** What members read. */
  readonly label: string;
  /** Its place and property, or -1, for the order of display. */
  readonly order: readonly [place: number, property: number];
}

/**
 * The place a setting belongs to.
 *
 * @param key - Dotted name of the setting.
 * @returns The place with the longest name that fits, or `undefined` for a setting that belongs to none.
 */
export function placeOf(key: string): SettingPlace | undefined {
  let best: SettingPlace | undefined;
  for (const place of SETTING_PLACES) {
    if (key.startsWith(place.prefix) && place.prefix.length > (best?.prefix.length ?? 0)) best = place;
  }
  return best;
}

/**
 * Composes the name of a setting.
 *
 * @param key - Dotted name of the setting.
 * @returns Its name and where it is shown.
 * @throws {Error} When neither its place nor a name of its own is known, which a test rules out for every
 *   setting of the renderer.
 */
export function nameSetting(key: string): SettingName {
  const place = placeOf(key);
  const own = Object.hasOwn(NAMES, key) ? NAMES[key] : undefined;
  const index = PROPERTY_NAMES.findIndex(({ property }) => property === key.slice(place?.prefix.length ?? 0));
  const property = PROPERTY_NAMES[index];
  const group = place?.group ?? own?.group;
  const label = own?.label ?? (property && (place?.subject ? `${place.subject} ${property.label.toLowerCase()}` : property.label));
  const section = own?.section ?? place?.section ?? property?.section;
  if (!group || !label || !section) throw new Error(`The theme setting ${key} has no plain name`);
  return {
    group,
    ...(place?.part ? { part: place.part } : {}),
    ...(place?.side ? { side: place.side } : {}),
    section,
    label,
    order: [place ? SETTING_PLACES.indexOf(place) : -1, index === -1 ? PROPERTY_NAMES.length + Object.keys(NAMES).indexOf(key) : index],
  };
}
