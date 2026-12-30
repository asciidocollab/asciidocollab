/**
 * Loads mermaid for every place that draws a diagram, set up so that a diagram says what its author wrote:
 * - We ship no icons. For one on a mind map node or a kanban card mermaid would leave room, and draw its
 *   name or a question mark there. They are taken out of what its parser read.
 * - In Markdown labels mermaid takes some asterisks and underscores for emphasis that are plain text, and
 *   drops them. The emphasis is worked out here instead, where the labels of every diagram pass on their
 *   way to the drawing, already known to be Markdown or not.
 * - The pictures in a flowchart are measured, which mermaid no longer does.
 * - The hand-drawn look, which a diagram asks for with `look: handDrawn`, is an extension since version 13.
 */

import { handDrawnLoader } from '@mermaid-js/plugin-hand-drawn/loader';
import type { DiagramPlugin, ExtensionPlugin, ExternalDiagram, Mermaid } from 'mermaid';

import { writeEmphasis } from './markdown-emphasis';
import { loadPictures, sizePictures } from './mermaid-pictures';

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

/** Every object in a parsed diagram, the ones that hold others first. */
function* partsOf(value: unknown): Generator<object> {
  if (typeof value !== 'object' || value === null) return;
  yield value;
  for (const held of Object.values(value)) yield* partsOf(held);
}

/** Takes the icons off the nodes. */
function dropIcons(parts: Iterable<object>): void {
  for (const part of parts) Reflect.deleteProperty(part, 'icon');
}

/** Works out the emphasis of ZenUML comments: they are always Markdown, and laid out unlike other labels. */
function readComments(parts: Iterable<object>): void {
  for (const part of parts) {
    const comment: unknown = Reflect.get(part, 'comment');
    if (typeof comment === 'string') Reflect.set(part, 'comment', writeEmphasis(comment.replaceAll(String.raw`\n`, '\n')));
  }
}

/** A diagram of mermaid with a change to what its parser read. */
function adapted<Model, Layout>(plugin: DiagramPlugin<Model, Layout>, change: (parts: Iterable<object>) => void): DiagramPlugin<Model, Layout> {
  const parse = plugin.parse.bind(plugin);
  return {
    ...plugin,
    parse(text, context) {
      const result = parse(text, context);
      change(partsOf(result.model));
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
    mermaid.registerPlugins([EMPHASIS, handDrawnLoader, ...DIAGRAMS], { replace: true }),
  ]);
  Object.assign(flowchart, adapted(flowchart, sizePictures));
}

let setup: { readonly mermaid: Mermaid; readonly done: Promise<void> } | undefined;

/**
 * Loads mermaid to draw a diagram, and sets it up before anybody draws with it. A failure is not
 * remembered, so the next diagram tries again.
 *
 * @param source - The text of the diagram, whose pictures are loaded too.
 * @returns The engine to draw every diagram with.
 * @throws {Error} When mermaid cannot be loaded, for example without a connection.
 */
export async function loadMermaid(source: string): Promise<Mermaid> {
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
  await loadPictures(mermaid, source);
  return mermaid;
}
