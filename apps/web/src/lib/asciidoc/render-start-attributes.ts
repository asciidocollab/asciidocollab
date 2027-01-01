/**
 * @file The attributes in effect at the top of a document, per renderer. The renders and every check
 * that expands the same includes on its own take them from here, so a conditional region opens in the
 * check exactly when it opens in the render. The two renderers differ: `ifdef::backend-html5[]` opens
 * in the HTML preview alone, `ifdef::backend-pdf[]` in the PDF alone.
 */

import { apiAttributeSeed } from '@asciidocollab/asciidoc-core';
import { SOFT_DEFAULT_SUFFIX } from '@asciidocollab/shared';
import type { BookReadings } from '@/lib/codemirror/book-readings';
import type { AttributeChange, RenderPlace } from '@/workers/render-protocol';
import { PDF_RENDER_INTRINSIC_ATTRIBUTES, RENDER_INTRINSIC_ATTRIBUTES } from './render-intrinsics';

/**
 * What a preview of an included file is not handed as an attribute: the flags Asciidoctor derives from the doctype, what
 * makes the title of a page, and the level offset, which is said on its own.
 */
const LEFT_OUT = /^(?:doctype-|(?:base)?backend-[^-]+-doctype-|(?:title|doctitle|showtitle|notitle|noheader|embedded|leveloffset)$)/;

/** What some text of the file finds that is another than what its conditions find. */
function changesTo(view: ReadonlyMap<string, string>, parser: ReadonlyMap<string, string>): Record<string, AttributeChange> {
  const names = [...new Set([...parser.keys(), ...view.keys()])].filter((name) => !LEFT_OUT.test(name) && view.get(name) !== parser.get(name));
  return Object.fromEntries(names.map((name) => [name, { before: parser.get(name) ?? null, after: view.get(name) ?? null }]));
}

/**
 * What holds at the top of an included file, for a preview of that file alone.
 *
 * @param book - Knows the attributes and level offsets of each include of the project.
 * @param fileId - The included file, by its id.
 * @param projectAttributes - The render options of the project.
 * @returns It, or undefined for the main file and for one that is not part of what the main file shows.
 */
export function placeOf(book: Pick<BookReadings, 'startOf' | 'offsetOf' | 'startOfBook'>, fileId: string, projectAttributes: Readonly<Record<string, string>>): RenderPlace | undefined {
  const levelOffset = book.offsetOf(fileId);
  const start = book.startOf(fileId);
  if (levelOffset === null || start === null) return undefined;
  const { parser, text, early } = start;
  const { startOfBook } = book;
  const attributes: Record<string, string> = {};
  for (const [name, value] of parser) if (!LEFT_OUT.test(name) && startOfBook.get(name) !== value) attributes[name] = value + SOFT_DEFAULT_SUFFIX;
  for (const name of startOfBook.keys()) if (!LEFT_OUT.test(name) && !parser.has(name)) attributes[`${name}!`] = SOFT_DEFAULT_SUFFIX;
  // At 0 the document knows no `leveloffset`, unless the project has one that would come back.
  if (levelOffset !== 0 || 'leveloffset' in projectAttributes) attributes.leveloffset = levelOffset + SOFT_DEFAULT_SUFFIX;
  const title = text.get('doctitle');
  return {
    attributes,
    // As an attribute from the start, the title of the book would be that of the file.
    inText: { ...changesTo(text, parser), ...(title !== undefined && { doctitle: { before: null, after: title } }) },
    inTextReadEarly: changesTo(early, parser),
  };
}

/**
 * The attributes the HTML render hands to Asciidoctor.
 *
 * `stem` is on by default, so an author who writes `stem:[…]` sees math without the `:stem:` header.
 * Its value is empty and overridable: the project, a document or an inherited scope can pick a notation or turn it
 * off with `:stem!:`. `showtitle` renders the title in embedded output, and nothing overrides it.
 *
 * @param projectAttributes - The project's render options, each ending in the `@` marker.
 * @param inherited - What the document inherits from the files that include it, marked the same way.
 * @returns Attribute name → value, soft defaults still marked.
 */
export function htmlRenderAttributes(
  projectAttributes: Readonly<Record<string, string>> = {},
  inherited: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return { stem: SOFT_DEFAULT_SUFFIX, ...projectAttributes, ...inherited, showtitle: '' };
}

/**
 * The seed for expanding a document's includes as the HTML render does: what Asciidoctor sets by
 * itself, under the attributes it is handed.
 *
 * @param renderAttributes - The output of {@link htmlRenderAttributes}.
 * @returns Attribute name → value, without the `@` marker.
 */
export function htmlIncludeSeed(renderAttributes: Readonly<Record<string, string>>): ReadonlyMap<string, string> {
  return new Map([...RENDER_INTRINSIC_ATTRIBUTES, ...apiAttributeSeed(renderAttributes)]);
}

/**
 * The attributes a PDF render hands to Asciidoctor. They override the document's header, so what the
 * PDF backend sets is the PDF set and never the HTML one, whose `doctype: article` turned every book
 * into an article. The names that start with `basebackend` are left out: handed over, they keep Asciidoctor from setting
 * `basebackend-html-doctype-book` and its like.
 *
 * @param rootAttributes - The attributes of the document the render starts from.
 * @returns Attribute name → value, soft defaults still marked.
 */
export function pdfRenderAttributes(rootAttributes: ReadonlyMap<string, string>): Map<string, string> {
  return new Map([...PDF_RENDER_INTRINSIC_ATTRIBUTES, ...rootAttributes].filter(([name]) => !name.startsWith('basebackend')));
}
