import type { Mermaid } from 'mermaid';

/**
 * Gives the pictures of a flowchart (`A@{ img: "…" }`) their own size. Mermaid 13 draws without a DOM and
 * cannot measure a picture, so it would squeeze each one into a square of 80 pixels. And it would leave an
 * empty place, without a word, where a picture cannot be loaded.
 */

/** The side of a picture that does not say its size, the one mermaid gives it. */
const UNKNOWN_SIDE = 80;

interface Size {
  readonly width: number;
  readonly height: number;
}

/** The size of each picture that was loaded, by its address: a diagram is drawn again while its author types. */
const sizes = new Map<string, Size>();

/** Stops the reading of a flowchart whose pictures were not measured, and names all of them. */
class UnmeasuredPictures extends Error {
  constructor(
    /** The addresses of the pictures. */
    readonly addresses: ReadonlySet<string>,
  ) {
    super(`The picture of a node cannot be loaded: ${[...addresses].join(', ').slice(0, 200)}`);
  }
}

/** Loads a picture to remember its size. One that cannot be loaded is not remembered. */
async function measure(address: string): Promise<void> {
  const picture = new Image();
  picture.src = address;
  try {
    await picture.decode();
  } catch {
    return;
  }
  sizes.set(address, { width: picture.naturalWidth || UNKNOWN_SIDE, height: picture.naturalHeight || UNKNOWN_SIDE });
}

/** The pictures of a diagram that have no known size. Mermaid's own parser finds them. */
async function unmeasured(mermaid: Mermaid, source: string): Promise<Iterable<string>> {
  try {
    await mermaid.parse(source);
  } catch (error) {
    // Mermaid wraps what a parser throws.
    const cause = error instanceof Error ? error.cause : undefined;
    if (cause instanceof UnmeasuredPictures) return cause.addresses;
  }
  return [];
}

/**
 * Loads the pictures of a diagram, to have their sizes when it is drawn. Any other fault in the diagram is
 * left for the drawing to report.
 *
 * @param mermaid - The engine, whose flowcharts pass through `sizePictures`.
 * @param source - The text of the diagram.
 */
export async function loadPictures(mermaid: Mermaid, source: string): Promise<void> {
  if (!source.includes('img')) return;
  await Promise.all(Array.from(await unmeasured(mermaid, source), measure));
}

/** Gives a node with a picture the size that its author left out, in the proportions of the picture. */
function sizePicture(node: object, picture: Size): void {
  const width: unknown = Reflect.get(node, 'assetWidth');
  const height: unknown = Reflect.get(node, 'assetHeight');
  const ratio = picture.width / picture.height;
  if (typeof width !== 'number') Reflect.set(node, 'assetWidth', typeof height === 'number' ? height * ratio : picture.width);
  if (typeof height !== 'number') Reflect.set(node, 'assetHeight', typeof width === 'number' ? width / ratio : picture.height);
}

/**
 * Sizes every picture in a parsed flowchart.
 *
 * @param parts - The nodes of the flowchart, among everything else in it, which stays as it is.
 * @throws {Error} When a picture was not loaded.
 */
export function sizePictures(parts: Iterable<object>): void {
  const missing = new Set<string>();
  for (const part of parts) {
    const address: unknown = Reflect.get(part, 'img');
    if (typeof address !== 'string') continue;
    const picture = sizes.get(address);
    if (picture) sizePicture(part, picture);
    else missing.add(address);
  }
  if (missing.size > 0) throw new UnmeasuredPictures(missing);
}
