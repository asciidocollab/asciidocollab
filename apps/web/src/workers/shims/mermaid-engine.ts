/**
 * Loads mermaid for every place that draws a diagram, set up so that a diagram says what its author wrote:
 * - We ship no icons. For one on a mind map node or a kanban card mermaid would leave room, and draw its
 *   name or a question mark there. They are taken out of what its parser read.
 * - In Markdown labels mermaid takes some asterisks and underscores for emphasis that are plain text, and
 *   drops them. The emphasis is worked out here instead, where the labels of every diagram pass on their
 *   way to the drawing, already known to be Markdown or not.
 * - The pictures in a flowchart are measured, which mermaid no longer does.
 * - A dark theme draws light lines and texts, which need its dark background to be seen on a white page.
 * - The hand-drawn look, which a diagram asks for with `look: handDrawn`, is an extension since version 13.
 */

import { handDrawnLoader } from '@mermaid-js/plugin-hand-drawn/loader';
import type { DiagramPlugin, ExtensionPlugin, ExternalDiagram, Mermaid } from 'mermaid';

import { writeEmphasis } from './markdown-emphasis';
import { loadPictures, placePictures, showPictures, type ParserSettings, type PictureSettings } from './mermaid-pictures';

type InlineSpans = NonNullable<Parameters<DiagramPlugin['render']>[2]['inline']>;

/** Has mermaid lay out each Markdown label with its emphasis worked out. */
function readingEmphasis({ label }: InlineSpans): Pick<InlineSpans, 'label'> {
  return {
    label(this: InlineSpans, raw, font, measurer, how) {
      const boxes = label?.(raw, font, measurer, how);
      if (boxes || how.markup !== 'markdown') return boxes;
      const source = writeEmphasis(raw);
      return source === raw ? undefined : (this.extract(source, font, measurer) ?? { source, boxes: [] });
    },
  };
}

/** Changes how the labels are read, in the one hook of a drawing that runs before they are laid out. */
const EMPHASIS: ExtensionPlugin = {
  id: 'markdown-emphasis',
  postParse(ast, { inline }) {
    if (inline) Object.assign(inline, readingEmphasis(inline));
    return ast;
  },
};

/** Marks the background of a dark theme. */
const BACKDROP = 'adc-backdrop';

const BACKDROP_RE = new RegExp(`<rect class="${BACKDROP}"[^>]*>`, 'g');

/** Adds the background of a dark theme, on top because the hook can only add at the end: `placeBackdrop` moves it. */
const DARK_BACKGROUND: ExtensionPlugin = {
  id: 'dark-background',
  postRender(tree, { theme }) {
    if (!theme.dark) return;
    for (const svg of tree.children(tree.root)) {
      const [x, y, width, height] = (tree.getAttr(svg, 'viewBox') ?? '').split(' ').map(Number);
      tree.append(svg, 'rect', { class: BACKDROP, x, y, width, height, fill: theme.color('background') });
    }
  },
};

/**
 * Puts the background behind the whole drawing. The diagrams that a diagram holds have one too, before
 * that of the drawing itself. They share its theme, and need none of their own.
 */
function placeBackdrop(svg: string): string {
  const backdrop = svg.match(BACKDROP_RE)?.at(-1);
  if (backdrop === undefined) return svg;
  return svg.replaceAll(BACKDROP_RE, '').replace(/^<svg\b[^>]*>/, (start) => start + backdrop);
}

/** Every object in a parsed diagram, the ones that hold others first. */
function* partsOf(value: unknown): Generator<object> {
  if (typeof value !== 'object' || value === null) return;
  yield value;
  for (const held of Object.values(value)) yield* partsOf(held);
}

/** Takes the icons off the nodes. */
function dropIcons(diagram: unknown): void {
  for (const part of partsOf(diagram)) Reflect.deleteProperty(part, 'icon');
}

/** Works out the emphasis of ZenUML comments: they are always Markdown, and laid out unlike other labels. */
function readComments(diagram: unknown): void {
  for (const part of partsOf(diagram)) {
    const comment: unknown = Reflect.get(part, 'comment');
    if (typeof comment === 'string') Reflect.set(part, 'comment', writeEmphasis(comment.replaceAll(String.raw`\n`, '\n')));
  }
}

/** A diagram of mermaid with a change to what its parser read. */
function adapted<Model, Layout>(plugin: DiagramPlugin<Model, Layout>, change: (diagram: Model, settings: ParserSettings) => void): DiagramPlugin<Model, Layout> {
  const parse = plugin.parse.bind(plugin);
  return {
    ...plugin,
    parse(text, context) {
      const result = parse(text, context);
      change(result.model, context.config);
      return result;
    },
  };
}

/**
 * The diagrams that are changed besides flowcharts, each loaded on first use. The detectors are mermaid's own: they get the
 * text without front matter, directives and comments.
 */
const DIAGRAMS: ExternalDiagram[] = [
  {
    id: 'mindmap',
    detector: (text) => /^\s*mindmap/.test(text),
    loader: async () => {
      const { mindmap } = await import('@mermaid-js/diagram-mindmap');
      return adapted(mindmap, dropIcons);
    },
  },
  {
    id: 'kanban',
    detector: (text) => /^\s*kanban/.test(text),
    loader: async () => {
      const { kanban } = await import('@mermaid-js/diagram-kanban');
      return adapted(kanban, dropIcons);
    },
  },
  {
    id: 'zenuml',
    detector: (text) => /^\s*zenuml(?![\w-])/.test(text),
    loader: async () => {
      const { zenuml } = await import('@mermaid-js/diagram-zenuml');
      return adapted(zenuml, readComments);
    },
  },
];

/**
 * Changes the diagrams of a newly loaded mermaid. The one for flowcharts is changed in place, because mermaid
 * draws swimlanes with it too, by settings and a layout that a diagram put in its place would lose.
 */
async function adapt(mermaid: Mermaid): Promise<void> {
  const [{ flowchart }] = await Promise.all([
    import('@mermaid-js/diagram-flowchart'),
    mermaid.registerPlugins([EMPHASIS, DARK_BACKGROUND, handDrawnLoader, ...DIAGRAMS], { replace: true }),
  ]);
  Object.assign(flowchart, adapted(flowchart, placePictures));
}

let setup: { readonly mermaid: Mermaid; readonly done: Promise<void> } | undefined;

/**
 * Loads mermaid, and sets it up before anybody draws with it. A failure is not remembered, so the next
 * diagram tries again.
 */
async function loadMermaid(): Promise<Mermaid> {
  const { default: mermaid } = await import('mermaid');
  if (setup?.mermaid !== mermaid) {
    setup = { mermaid, done: adapt(mermaid) };
  }
  try {
    await setup.done;
  } catch (error) {
    setup = undefined;
    throw error;
  }
  return mermaid;
}

/**
 * Draws a diagram.
 *
 * @param id - The id of the drawn SVG, and the prefix of the ids in it.
 * @param source - The text of the diagram.
 * @param config - The settings, which the diagram's own ones add to.
 * @param skipRemotePicture - Draws no picture that is on another server, and is told the address of each.
 * @returns The SVG markup, not sanitized.
 * @throws {Error} When the diagram has a fault, or something it needs cannot be loaded.
 */
export async function drawMermaid(
  id: string,
  source: string,
  config: PictureSettings,
  skipRemotePicture?: PictureSettings['skipRemotePicture'],
): Promise<string> {
  const mermaid = await loadMermaid();
  // Written even when it is absent, over anything of that name in the configuration file.
  const settings: PictureSettings = { ...config, skipRemotePicture };
  await loadPictures(mermaid, source, settings);
  // The settings are those of the page: another diagram may set its own whenever this one waits.
  mermaid.initialize(settings);
  const { svg } = await mermaid.render(id, source);
  return showPictures(placeBackdrop(svg));
}
