/**
 * @file One sentence on what each theme setting does, for people who do not know the renderer.
 *
 * Most sentences are composed: what a property does ({@link PROPERTY_SENTENCES}) and how a sentence
 * speaks of the place it is for (`text` in `theme-labels.ts`). A setting whose effect is not plain from
 * those two has a sentence of its own.
 */

import { PROPERTY_NAMES, placeOf } from './theme-labels';

/** What each shared property does, given the words for the place it is for. */
const PROPERTY_SENTENCES: Readonly<Record<string, ((text: string) => string) | undefined>> = {
  content: (text) => `What is printed as ${text}.`,
  display: (text) => `Shows or hides ${text}.`,
  'font-size': (text) => `The text size of ${text}.`,
  'font-color': (text) => `The text colour of ${text}.`,
  'font-family': (text) => `The font of ${text}. The theme or one it is based on has to declare it.`,
  'font-style': (text) => `Normal, bold or italic letters for ${text}.`,
  'text-align': (text) => `How the lines of ${text} are aligned.`,
  'line-height': (text) => `The distance between the lines of ${text}, as a multiple of the text size.`,
  'text-transform': (text) => `Capitals, small capitals or small letters for ${text}, whatever was typed.`,
  'font-kerning': (text) => `Moves pairs of letters such as “AV” closer together in ${text}.`,
  'font-size-min': (text) => `The smallest size that ${text} may shrink to when a line does not fit.`,
  'text-decoration': (text) => `Draws a line under or through ${text}.`,
  'text-decoration-color': (text) => `The colour of the line under or through ${text}.`,
  'text-decoration-width': (text) => `The thickness of the line under or through ${text}.`,
  align: (text) => `The place of ${text} between the left and right edges.`,
  'vertical-align': (text) => `The place of ${text} between the top and bottom of its space.`,
  top: (text) => `The distance from the top of the page to ${text}. A percentage is a share of the page height.`,
  height: (text) => `How much of the page is kept for ${text}. Without a height, there is none.`,
  'background-color': (text) => `The colour behind ${text}.`,
  'background-image': (text) => `A picture behind ${text}.`,
  'border-color': (text) => `The colour of the border around ${text}.`,
  'border-width': (text) => `The thickness of the border around ${text}; 0 draws none.`,
  'border-left-width': (text) => `The thickness of the line to the left of ${text}. While it is more than 0, no other side has a line.`,
  'border-style': (text) => `Whether the border around ${text} is solid, dashed, dotted or double.`,
  'border-radius': (text) => `How round the corners around ${text} are; 0 gives square corners.`,
  'border-offset': (text) => `How far the background and border go beyond ${text}.`,
  padding: (text) => `The space between ${text} and the edges around it.`,
  margin: (text) => `The space around ${text}.`,
  'margin-top': (text) => `The space above ${text}.`,
  'margin-bottom': (text) => `The space below ${text}.`,
  'margin-left': (text) => `The space to the left of ${text}.`,
  'margin-right': (text) => `The space to the right of ${text}.`,
  'margin-page-top': (text) => `The space above ${text} at the top of a page.`,
  'margin-inside': (text) => `The space between ${text} and what they describe.`,
  'margin-outside': (text) => `The space between ${text} and the text before or after.`,
  'item-spacing': (text) => `The space between the items of ${text}.`,
  columns: (text) => `The number of columns of ${text}.`,
  'column-gap': (text) => `The space between the columns of ${text}, when there are several.`,
  'column-rule-color': (text) => `The colour of the dividing line in ${text}.`,
  'column-rule-width': (text) => `The thickness of the dividing line in ${text}; 0 draws none.`,
  'column-rule-style': (text) => `Whether the dividing line in ${text} is solid, dashed, dotted or double.`,
  'column-rule-spacing': (text) => `The space around the dividing lines in ${text}.`,
  end: (text) => `Whether ${text} are above or below.`,
  'max-width': (text) => `The greatest width of ${text}. A percentage is a share of the space.`,
};

const CONTENT_OF_RUNNING_TEXT = '{page-number}, {page-count}, {document-title} and {chapter-title} are replaced on each page.';

/** The sentences of settings that cannot be composed, or would say too little. */
export const DESCRIPTIONS: Readonly<Record<string, string>> = {
  extends: 'The theme this one builds on: a bundled theme such as `default`, or the path of a theme file in the project. What this theme does not set comes from there.',

  'page.size': 'The size of the paper: a name such as A4 or Letter, or a width and a height.',
  'page.layout': 'Whether pages are upright or on their side.',
  'page.margin': 'The space between the edges of the page and its content.',
  'page.margin-inner': 'The margin at the spine. It replaces the left or right margin when the document is made for a printing press.',
  'page.margin-outer': 'The margin away from the spine. It replaces the left or right margin when the document is made for a printing press.',
  'page.margin-rotated': 'The margins of pages that the document turns on their side.',
  'page.columns': 'The number of columns the text is set in. It works for articles, not for books.',
  'page.background-image.recto': 'A picture behind right-hand pages, instead of the one for all pages.',
  'page.background-image.verso': 'A picture behind left-hand pages, instead of the one for all pages.',
  'page.foreground-image': 'A picture drawn over the content of every page, such as a watermark.',
  'page.numbering.start-at': 'The page that is counted as number 1. Pages before it have small Roman numerals.',
  'page.initial-zoom': 'How much of the page a PDF reader shows when it opens the document.',
  'page.mode': 'What a PDF reader shows beside the page when it opens the document.',
  'cover.front.image': 'A picture or a PDF page used as the first page of the document.',
  'cover.back.image': 'A picture or a PDF page used as the last page of the document.',
  'section.indent': 'How far the text under a heading is moved in from the margins, while headings stay where they are.',

  'horizontal-rhythm': 'A distance that other settings can calculate with. It changes nothing by itself.',
  'vertical-rhythm': 'A distance that other settings can calculate with. It changes nothing by itself.',
  'base.line-height-length': 'The height of one line of text, for other settings to calculate with. It changes nothing by itself.',
  'base.font-size-large': 'A larger text size that other settings can calculate with. It changes nothing by itself.',
  'base.font-size-small': 'A smaller text size that other settings can calculate with. It changes nothing by itself.',
  'base.border-width': 'A thickness that other settings can calculate with. It changes nothing by itself.',
  'base.border-radius': 'A radius that other settings can calculate with. It changes nothing by itself.',
  'base.font-family': 'The font of all text that has no other setting. The theme or one it is based on has to declare it.',
  'base.font-size': 'The size of all text that has no other setting. Sizes in `em` and `rem` are measured against it.',
  'base.font-size-min': 'The smallest size that text may shrink to when it does not fit.',
  'base.font-style': 'Normal, bold or italic letters for all text that has no other setting.',
  'base.text-align': 'How the lines of paragraphs are aligned.',
  'base.border-color': 'The colour of borders and lines that have no colour of their own.',
  'base.hyphens': 'Whether long words may be divided at the end of a line. The code of a language, such as `de`, chooses its rules.',
  quotes: 'The four characters used for quotation marks: double opening and closing, then single opening and closing.',
  'prose.margin-bottom': 'The space after a paragraph.',
  'prose.margin-inner': 'The space between two paragraphs in a row, instead of the space after a paragraph.',
  'prose.text-indent': 'How far the first line of a paragraph is moved in.',
  'prose.text-indent-inner': 'How far the first line is moved in when a paragraph follows another one.',
  'block.margin-bottom': 'The space after lists, tables, images and other blocks.',
  'block.anchor-top': 'How much of the page above a block stays in view when a link leads to it.',
  'thematic-break.border-color': 'The colour of a dividing line.',
  'thematic-break.border-width': 'The thickness of a dividing line.',
  'thematic-break.border-style': 'Whether a dividing line is solid, dashed, dotted or double.',
  'thematic-break.padding': 'The space above and below a dividing line.',
  'thematic-break.margin-top': 'The space above a dividing line. It counts only when no space around the line is set.',

  'heading.min-height-after': 'How much room has to be left under a heading. With less, the heading moves to the next page.',
  'heading.chapter.break-before': 'Whether every chapter begins on a new page.',
  'heading.part.break-before': 'Whether every part of a book begins on a new page.',
  'heading.part.break-after': 'Whether the text after the title of a part begins on a new page.',

  'link.background-color': 'The colour behind links.',
  'kbd.separator': 'The sign between keys that are pressed together, such as the plus in Ctrl+C.',
  'button.content': 'How the name of a button is written. `%s` stands for the name.',
  'menu.caret-content': 'The sign between the entries of a menu, as in File › Save.',

  'list.indent': 'How far the items of a list are moved in.',
  'list.marker-font-color': 'The colour of bullets and numbers in lists.',
  'description-list.term-spacing': 'The space between a term and its description.',
  'description-list.description-indent': 'How far a description is moved in from its term.',

  'code.line-gap': 'The gap between the coloured backgrounds of lines of code.',
  'code.highlight-background-color': 'The colour behind lines of code that the document highlights.',
  'code.linenum-font-color': 'The colour of the numbers in front of lines of code.',
  'conum.glyphs': 'The look of the callout numbers in code: a circle, a filled circle, or characters of your own.',
  'conum.font-family': 'The font of callout numbers. It has to contain numbers in circles.',
  'callout-list.marker-font-color': 'The colour of the numbers in the list that explains the callouts.',
  'callout-list.margin-top-after-code': 'The space between a code block and the list that explains its callouts.',

  'admonition.label.min-width': 'The smallest width of the column that holds the label or icon.',
  'admonition.label.text-align': 'Where the label or icon sits between the edges of its column.',
  'admonition.label.vertical-align': 'Where the label or icon sits beside the text: at the top, in the middle or at the bottom.',
  'admonition.icon.<name>.name': 'The name of the icon from the icon fonts, such as `fas-fire`.',
  'admonition.icon.<name>.image': 'A picture of the project used as the icon, instead of one from the icon fonts.',
  'admonition.icon.<name>.stroke-color': 'The colour of the icon.',
  'admonition.icon.<name>.size': 'The greatest size of the icon.',
  'admonition.column-rule-color': 'The colour of the line between the label and the text.',
  'admonition.column-rule-width': 'The thickness of the line between the label and the text; 0 draws none.',
  'admonition.column-rule-style': 'Whether the line between the label and the text is solid, dashed, dotted or double.',

  'table.border-style': 'Whether the border around tables is solid, dashed or dotted.',
  'table.cell.padding': 'The space between the text of a cell and its edges.',
  'table.asciidoc-cell.style': 'Whether cells with AsciiDoc content look like the other cells or like the text outside the table.',
  'table.grid-color': 'The colour of the lines between cells.',
  'table.grid-width': 'The thickness of the lines between cells; 0 draws none.',
  'table.grid-style': 'Whether the lines between cells are solid, dashed or dotted.',
  'table.head.cell-padding': 'The space between the text of a heading cell and its edges.',
  'table.head.border-bottom-color': 'The colour of the line under the heading row.',
  'table.head.border-bottom-width': 'The thickness of the line under the heading row; 0 draws none.',
  'table.head.border-bottom-style': 'Whether the line under the heading row is solid, dashed or dotted.',
  'table.body.stripe-background-color': 'The colour behind every second row, in tables that the document stripes.',

  'image.width': 'The width of images when the document does not say. A percentage is a share of the space.',
  'image.border-fit': 'Whether the border goes around the image or takes the full width of the text.',
  'image.float-gap': 'The space between an image and the text that flows around it.',
  'image.alt.content': 'What is printed when an image cannot be shown. `%{alt}` stands for its text and `%{target}` for its file.',
  'caption.end': 'Documented as the side of every caption, but the renderer does not use it. Each kind of block has a setting that works.',
  'svg.font-family': 'The font of text in SVG drawings that name none.',
  'svg.fallback-font-family': 'The font of text in SVG drawings whose own font is not in the theme.',

  'title-page': 'Whether there may be a title page. An article has one only when the document asks for it.',
  'title-page.background-image': 'A picture behind the title page.',
  'title-page.logo.image': 'The picture shown as the logo.',
  'title-page.logo.align': 'Where the logo sits between the left and right margins.',
  'title-page.authors.content': 'How an author is written. {author}, {email} and {url} stand for what is known of them.',
  'title-page.authors.content-name-only': 'How an author is written who has neither an email address nor a web address.',
  'title-page.authors.content-with-email': 'How an author is written who has an email address.',
  'title-page.authors.content-with-url': 'How an author is written who has a web address.',
  'title-page.authors.delimiter': 'What is written between two authors.',
  'title-page.revision.delimiter': 'What is written between the number and the date of the revision.',

  'toc.indent': 'How far each level of the contents is moved in from the one above it.',
  'toc.hanging-indent': 'How far the second and later lines of a long entry are moved in.',
  'toc.break-after': 'Whether what follows the contents begins on a new page.',
  'toc.margin-top': 'The space above the contents, when they are not on a page of their own.',
  'toc.dot-leader.content': 'The characters repeated between an entry and its page number. Two single quotes with nothing between them print none.',
  'toc.dot-leader.levels': 'The levels whose entries have dots: all, none, or their numbers.',

  'running-content.start-at': 'The first page that has a header and a footer.',
  ...Object.fromEntries(
    ['header', 'footer'].flatMap((area) => [
      [`${area}.border-color`, `The colour of the line between the ${area} and the page.`],
      [`${area}.border-width`, `The thickness of the line between the ${area} and the page; 0 draws none.`],
      [`${area}.border-style`, `Whether the line between the ${area} and the page is solid, dashed, dotted or double.`],
      [`${area}.columns`, `How the width of the ${area} is divided between its left, centre and right part.`],
      [`${area}.recto.columns`, `How the width of the ${area} is divided on right-hand pages.`],
      [`${area}.verso.columns`, `How the width of the ${area} is divided on left-hand pages.`],
      [`${area}.vertical-align`, `Where the text of the ${area} sits between its top and bottom, and how far it is moved from there.`],
      [`${area}.image-vertical-align`, `Where pictures in the ${area} sit between its top and bottom.`],
      [`${area}.content-margin`, `The space between the edges of the ${area} and its text. Its background still fills it.`],
      [`${area}.recto.content-margin`, `The space between the edges of the ${area} and its text on right-hand pages.`],
      [`${area}.verso.content-margin`, `The space between the edges of the ${area} and its text on left-hand pages.`],
      [`${area}.sectlevels`, `How many levels of headings {section-title} in the ${area} follows.`],
      [`${area}.title-style`, `Whether titles in the ${area} have the numbers and labels they have in the document.`],
      [`${area}.column-rule-color`, `The colour of the lines between the three parts of the ${area}.`],
      [`${area}.column-rule-width`, `The thickness of the lines between the three parts of the ${area}; 0 draws none.`],
      [`${area}.column-rule-style`, `Whether the lines between the three parts of the ${area} are solid, dashed, dotted or double.`],
      ...['recto', 'verso'].flatMap((side) =>
        (['left', 'center', 'right'] as const).map((column) => {
          const key = `${area}.${side}.${column}.content`;
          return [key, `The text in ${placeOf(key)?.text}. ${CONTENT_OF_RUNNING_TEXT}`];
        }),
      ),
    ]),
  ),

  'role.<name>.font-style': 'Normal, bold or italic letters for text with this role. “Italic, not bold” is for words within a line. It stops the export when a whole paragraph has this role.',
  'footnotes.margin-top': 'The space above the footnotes, or whether they are kept at the bottom of the page.',
  'footnotes.item-spacing': 'The space between two footnotes.',
  'font.catalog': 'The fonts this theme can use, each with its files. Without fonts of its own, a theme has those of the theme it is based on.',
  'font.fallbacks': 'The fonts that are tried, in this order, for a character that the chosen font does not have.',
};

/**
 * One sentence on what a setting does.
 *
 * @param key - Dotted name of a setting of the renderer.
 * @returns The sentence.
 * @throws {Error} When there is none, which a test rules out for every setting of the renderer.
 */
export function describeSetting(key: string): string {
  if (Object.hasOwn(DESCRIPTIONS, key)) return DESCRIPTIONS[key];
  const place = placeOf(key);
  const property = PROPERTY_NAMES.find((candidate) => candidate.property === key.slice(place?.prefix.length ?? 0));
  const sentence = property && PROPERTY_SENTENCES[property.property];
  if (!place || !sentence) throw new Error(`The theme setting ${key} has no description`);
  return sentence(place.text);
}
