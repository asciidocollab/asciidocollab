import type { flowchart } from '@mermaid-js/diagram-flowchart';
import type { DiagramPlugin, InitializeConfig, Mermaid } from 'mermaid';

/**
 * Gives the pictures of a flowchart (`A@{ img: "…" }`) their own size. Mermaid 13 draws without a DOM and
 * cannot measure a picture, so it would squeeze each one into a square of 80 pixels. And it would leave an
 * empty place, without a word, where a picture cannot be loaded, or where it refuses the address, as it
 * does with SVG data and with `//host/a.png`. A picture runs no script, so every address that loads is shown.
 */

/** The side of a picture that does not say its size, the one mermaid gives it. */
const UNKNOWN_SIDE = 80;

/** What mermaid's parser reads in a flowchart. */
type FlowModel = ReturnType<(typeof flowchart)['parse']>['model'];

/** The longest side that mermaid draws. */
const LONGEST_SIDE = 4000;

/**
 * Begins what stands in for the address of a picture while mermaid draws: a relative address, which it takes.
 * The rest is the address in Base64, because mermaid looks into what is percent-encoded.
 */
const STAND_IN = 'adc-picture/';

const STAND_IN_RE = new RegExp(String.raw`(<image\b[^>]*?\shref=")${STAND_IN}([^"]*)"`, 'g');

/** The settings of a drawing, with what is to happen to a picture on another server. */
export interface PictureSettings extends InitializeConfig {
  /**
   * Given for a drawing that may not reach another server. It is told the address of each picture that would,
   * and the node is drawn without it. A diagram cannot set this, because mermaid takes no setting from it that
   * mermaid does not know.
   */
  readonly skipRemotePicture?: ((address: string) => void) | undefined;
}

/** The same settings as mermaid hands them to its parsers. */
export type ParserSettings = Parameters<DiagramPlugin['parse']>[1]['config'] & Pick<PictureSettings, 'skipRemotePicture'>;

/**
 * Whether a browser would ask another server for this address. It ignores white space and control characters
 * in an address, and takes a backslash for a slash.
 */
function isRemote(address: string): boolean {
  const read = address.replaceAll(/[\p{Cc}\s]/gu, '');
  return /^(?:[a-z][a-z\d+.-]*:|[/\\]{2})/i.test(read) && !/^data:/i.test(read);
}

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
async function unmeasured(mermaid: Mermaid, source: string, settings: PictureSettings): Promise<Iterable<string>> {
  try {
    mermaid.initialize(settings);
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
 * @param mermaid - The engine, whose flowcharts pass through `placePictures`.
 * @param source - The text of the diagram.
 * @param settings - The settings it is drawn with.
 */
export async function loadPictures(mermaid: Mermaid, source: string, settings: PictureSettings): Promise<void> {
  if (!source.includes('img')) return;
  const tried = new Set<string>();
  // The reading stops at the first flowchart with such pictures, and the diagram may hold more flowcharts.
  for (;;) {
    const untried = [...(await unmeasured(mermaid, source, settings))].filter((address) => !tried.has(address));
    if (untried.length === 0) return;
    for (const address of untried) tried.add(address);
    await Promise.all(untried.map(measure));
  }
}

/** A side that the author gave, if it is one. */
function given(side: number | undefined): number | undefined {
  return side !== undefined && side > 0 ? side : undefined;
}

/**
 * The size of a picture on a node. A side that the author left out follows from the other one, and so
 * does the width of a picture that has to keep its proportions.
 */
function sizeOf(node: FlowModel['vertices'][number], picture: Size): Size {
  const ratio = picture.width / picture.height;
  const givenHeight = given(node.assetHeight);
  const givenWidth = node.constraint === 'on' && givenHeight !== undefined ? undefined : given(node.assetWidth);
  const width = givenWidth ?? (givenHeight === undefined ? picture.width : givenHeight * ratio);
  const height = givenHeight ?? width / ratio;
  const scale = Math.min(1, LONGEST_SIDE / Math.max(width, height));
  return { width: width * scale, height: height * scale };
}

/**
 * Sizes every picture in a parsed flowchart, and puts a stand-in in the place of its address.
 *
 * @param diagram - What the parser read.
 * @param settings - The settings it is drawn with.
 * @throws {Error} When a picture was not loaded.
 */
export function placePictures(diagram: FlowModel, { skipRemotePicture }: ParserSettings): void {
  const missing = new Set<string>();
  for (const node of diagram.vertices) {
    if (!node.img) continue;
    if (skipRemotePicture !== undefined && isRemote(node.img)) {
      skipRemotePicture(node.img);
      Reflect.deleteProperty(node, 'img');
      continue;
    }
    const picture = sizes.get(node.img);
    if (!picture) {
      missing.add(node.img);
      continue;
    }
    const { width, height } = sizeOf(node, picture);
    Object.assign(node, { img: STAND_IN + btoa(encodeURIComponent(node.img)), assetWidth: width, assetHeight: height });
  }
  if (missing.size > 0) throw new UnmeasuredPictures(missing);
}

/**
 * Puts the addresses of the pictures back.
 *
 * @param svg - A diagram drawn after `placePictures`.
 * @returns The same diagram, with its pictures.
 */
export function showPictures(svg: string): string {
  return svg.replaceAll(STAND_IN_RE, (_image, before: string, address: string) => {
    const written = decodeURIComponent(atob(address)).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
    return `${before}${written}"`;
  });
}
