/**
 * Loads mermaid for every place that draws a diagram, set up so that a diagram says what its author wrote:
 * - We ship no icons. For one on a mind map node or a kanban card mermaid would leave room, and draw its
 *   name or a question mark there. They are taken out of what its parser read.
 * - In Markdown labels mermaid takes some asterisks and underscores for emphasis that are plain text, and
 *   drops them. The emphasis is worked out here instead, where the labels of every diagram pass on their
 *   way to the drawing, already known to be Markdown or not.
 * - The hand-drawn look, which a diagram asks for with `look: handDrawn`, is an extension since version 13.
 */

import { handDrawnLoader } from '@mermaid-js/plugin-hand-drawn/loader';
import type { DiagramPlugin, ExtensionPlugin, ExternalDiagram, Mermaid } from 'mermaid';

import { writeEmphasis } from './markdown-emphasis';

type InlineSpans = NonNullable<Parameters<DiagramPlugin['render']>[2]['inline']>;

/** The dash of a private member of a class, where Markdown would begin a list; a list has more lines. */
const PRIVATE_MEMBER_RE = /^(\s*)-(?= )(?![\S\s]*(?:<br|\n))/i;

/** Has mermaid lay out each Markdown label with its emphasis worked out. */
function readingEmphasis({ label }: InlineSpans, diagram: string): Pick<InlineSpans, 'label'> {
  return {
    label(this: InlineSpans, raw, font, measurer, how) {
      const boxes = label?.(raw, font, measurer, how);
      if (boxes || how.markup !== 'markdown') return boxes;
      const source = writeEmphasis(diagram === 'class' ? raw.replace(PRIVATE_MEMBER_RE, String.raw`$1\-`) : raw);
      return source === raw ? undefined : (this.extract(source, font, measurer) ?? { source, boxes: [] });
    },
  };
}

/** Changes how the labels are read, in the one hook of a drawing that runs before they are laid out. */
const EMPHASIS: ExtensionPlugin = {
  id: 'markdown-emphasis',
  postParse(ast, { inline, diagram }) {
    if (inline) Object.assign(inline, readingEmphasis(inline, diagram));
    return ast;
  },
};

/** Does the same to every object in a parsed diagram. */
function visit(value: unknown, change: (holder: object) => void): void {
  if (typeof value !== 'object' || value === null) return;
  change(value);
  for (const held of Object.values(value)) visit(held, change);
}

/** Takes the icon off a node. */
function dropIcon(node: object): void {
  Reflect.deleteProperty(node, 'icon');
}

/** Works out the emphasis of a ZenUML comment: it is always Markdown, and laid out unlike other labels. */
function readComment(statement: object): void {
  const comment: unknown = Reflect.get(statement, 'comment');
  if (typeof comment === 'string') Reflect.set(statement, 'comment', writeEmphasis(comment));
}

/** A diagram of mermaid with a change to what its parser read. */
function adapted<Model, Layout>(plugin: DiagramPlugin<Model, Layout>, change: (holder: object) => void): DiagramPlugin<Model, Layout> {
  return {
    ...plugin,
    parse(text, context) {
      const result = plugin.parse(text, context);
      visit(result.model, change);
      return result;
    },
  };
}

/**
 * The diagrams that are changed, each loaded on first use. The detectors are mermaid's own: they get the
 * text without front matter, directives and comments.
 */
const DIAGRAMS: ExternalDiagram[] = [
  {
    id: 'mindmap',
    detector: (text) => /^\s*mindmap/.test(text),
    loader: async () => {
      const { mindmap } = await import('@mermaid-js/diagram-mindmap');
      return adapted(mindmap, dropIcon);
    },
  },
  {
    id: 'kanban',
    detector: (text) => /^\s*kanban/.test(text),
    loader: async () => {
      const { kanban } = await import('@mermaid-js/diagram-kanban');
      return adapted(kanban, dropIcon);
    },
  },
  {
    id: 'zenuml',
    detector: (text) => /^\s*zenuml(?![\w-])/.test(text),
    loader: async () => {
      const { zenuml } = await import('@mermaid-js/diagram-zenuml');
      return adapted(zenuml, readComment);
    },
  },
];

let setup: { readonly mermaid: Mermaid; readonly done: Promise<void> } | undefined;

/**
 * Loads mermaid, and sets it up before anybody draws with it. A failure is not remembered, so the next
 * diagram tries again.
 *
 * @returns The engine to draw every diagram with.
 * @throws {Error} When mermaid cannot be loaded, for example without a connection.
 */
export async function loadMermaid(): Promise<Mermaid> {
  const { default: mermaid } = await import('mermaid');
  if (setup?.mermaid !== mermaid) {
    setup = { mermaid, done: mermaid.registerPlugins([EMPHASIS, handDrawnLoader, ...DIAGRAMS], { replace: true }) };
  }
  try {
    await setup.done;
  } catch (error) {
    setup = undefined;
    throw error;
  }
  return mermaid;
}
