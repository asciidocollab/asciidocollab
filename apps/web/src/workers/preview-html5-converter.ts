import { Block, Document, Html5Converter, Inline } from 'asciidoctor';
import { unambiguousImageTarget } from '../lib/asciidoc/image-source';
import { withDeepHeading } from './deep-heading';

/** The attribute that holds a block image's target. */
const TARGET = 'target';
/** The attribute Asciidoctor joins in front of an image target. */
const IMAGES_DIRECTORY = 'imagesdir';
/** What Asciidoctor writes on both sides of a name that stands for the number of a footnote until it knows that. */
const FOOTNOTE_MARK = '\u0001\u0001';

/**
 * The `imagesdir` in effect at a node: its own, else the document's.
 *
 * @param node - The image block or inline image.
 * @returns The folder, or null when none is set.
 */
function imagesDirectoryAt(node: Block | Inline): string | null {
  const directory: unknown = node.getAttribute(IMAGES_DIRECTORY, null, true);
  return typeof directory === 'string' ? directory : null;
}

/**
 * Converts `node` with no `imagesdir` of its own in effect, then puts back what it had, so the joined
 * target handed to Asciidoctor is not joined to the folder a second time.
 *
 * @param node - The image block or inline image.
 * @param convert - Converts the node.
 * @returns The converted HTML.
 */
async function withoutImagesDirectory(node: Block | Inline, convert: () => Promise<string>): Promise<string> {
  const own: unknown = node.hasAttribute(IMAGES_DIRECTORY) ? node.getAttribute(IMAGES_DIRECTORY) : undefined;
  node.setAttribute(IMAGES_DIRECTORY, '');
  try {
    return await convert();
  } finally {
    if (own === undefined) node.removeAttribute(IMAGES_DIRECTORY);
    else node.setAttribute(IMAGES_DIRECTORY, own);
  }
}

/** The attributes that make Asciidoctor write the contents, and the name section of a manual page, above the text. */
const HEADER_PARTS: ReadonlySet<string> = new Set(['toc', 'manpurpose']);

/**
 * A document as the converter of its body should find it. The header that `noheader` hides is no part of the body, so
 * Asciidoctor writes it there all the same, and it hides the header of a whole page only. The text still finds
 * everything, since it asks the document itself.
 *
 * @param document - One that is about to be converted.
 * @returns The same one, or a view of it that has nothing to write above its text.
 */
function withoutHiddenHeader(document: Document): Document {
  if (document.isNested() || !document.isNoheader()) return document;
  return Object.create(document, {
    isNotitle: { value: () => true },
    hasAttribute: { value: (name: string) => !HEADER_PARTS.has(name) && document.hasAttribute(name) },
    content: { value: () => document.content() },
  });
}

/**
 * Asciidoctor's HTML converter, except that an image whose path does not decode is converted with its
 * `%` escaped, so the address in the preview reads back to the target as written and the preview shows
 * the file the editor and the PDF export resolve, or none where they refuse it. The address Asciidoctor
 * writes otherwise encodes only spaces, and `image::50% off%20.png[]` would read back as `50% off .png`.
 *
 * It also numbers the footnotes that Asciidoctor leaves without a number, and hides the header where `noheader` asks for it.
 */
export class PreviewHtml5Converter extends Html5Converter {
  /**
   * Converts a block image, with its target made unambiguous where it does not decode.
   *
   * @param node - The block image node.
   * @returns The block's HTML.
   */
  override async convert_image(node: unknown): Promise<string> {
    if (!(node instanceof Block)) return super.convert_image(node);
    const target: unknown = node.getAttribute(TARGET);
    if (typeof target !== 'string') return super.convert_image(node);
    const unambiguous = unambiguousImageTarget(target, imagesDirectoryAt(node));
    if (unambiguous === null) return super.convert_image(node);
    return withoutImagesDirectory(node, async () => {
      node.setAttribute(TARGET, unambiguous);
      try {
        return await super.convert_image(node);
      } finally {
        node.setAttribute(TARGET, target);
      }
    });
  }

  /**
   * Converts an inline image, with its target made unambiguous where it does not decode. An icon is
   * not a project file and is left to Asciidoctor.
   *
   * @param node - The inline image node.
   * @returns The inline image's HTML.
   */
  override async convert_inline_image(node: unknown): Promise<string> {
    if (!(node instanceof Inline) || node.type === 'icon' || node.target === null) return super.convert_inline_image(node);
    const { target } = node;
    const unambiguous = unambiguousImageTarget(target, imagesDirectoryAt(node));
    if (unambiguous === null) return super.convert_inline_image(node);
    return withoutImagesDirectory(node, async () => {
      node.target = unambiguous;
      try {
        return await super.convert_inline_image(node);
      } finally {
        node.target = target;
      }
    });
  }

  /**
   * Converts a section, whose title is a heading at each level.
   *
   * @param node - The section.
   * @returns Its HTML.
   */
  override async convert_section(node: unknown): Promise<string> {
    return withDeepHeading(await super.convert_section(node));
  }

  /**
   * Converts a title that opens no section, which is a heading at each level too.
   *
   * @param node - The title.
   * @returns Its HTML.
   */
  override async convert_floating_title(node: unknown): Promise<string> {
    return withDeepHeading(await super.convert_floating_title(node));
  }

  /**
   * Converts the body of a document, or of a table cell that holds one, and gives every footnote used again in a
   * list or a table its number. Asciidoctor reads such text before it counts the footnotes, so it writes a name in
   * place of the number and looks the footnote up by that name later. The first use replaces the name by the number,
   * and the next one finds nothing and shows the name.
   *
   * This can go once Asciidoctor numbers them all itself. Until then it changes nothing where no name is left.
   *
   * @param node - The document node.
   * @returns The body's HTML.
   */
  override async convert_embedded(node: unknown): Promise<string> {
    if (!(node instanceof Document)) return super.convert_embedded(node);
    const waiting = node.footnotes
      .map((footnote) => ({ footnote, name: String(footnote.index) }))
      .filter(({ name }) => name.startsWith(FOOTNOTE_MARK));
    const html = await super.convert_embedded(withoutHiddenHeader(node));
    if (waiting.length === 0) return html;
    const numbers = new Map(waiting.map(({ footnote, name }) => [name.replaceAll(FOOTNOTE_MARK, ''), String(footnote.index)]));
    return html.split(FOOTNOTE_MARK).map((part) => numbers.get(part) ?? part).join('');
  }
}
