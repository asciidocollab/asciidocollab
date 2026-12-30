/**
 * Loads mermaid for every place that draws a diagram, set up so that a diagram says what its author wrote:
 * - We ship no icons. For one on a mind map node or a kanban card mermaid would leave room, and draw its
 *   name or a question mark there. They are taken out of what its parser read.
 * - In Markdown labels mermaid takes some asterisks and underscores for emphasis that are plain text, and
 *   drops them. The emphasis is worked out here instead, where every label passes on its way to the
 *   drawing, already known to be Markdown or not.
 */

import type { DiagramPlugin, ExternalDiagram, Mermaid } from 'mermaid';

import { writeEmphasis } from './markdown-emphasis';

type RenderContext = Parameters<DiagramPlugin['render']>[2];
type InlineSpans = NonNullable<RenderContext['inline']>;

/** Takes the icons out of a parsed diagram. */
function dropIcons(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  Reflect.deleteProperty(value, 'icon');
  for (const held of Object.values(value)) dropIcons(held);
}

/** Has mermaid lay out each Markdown label with its emphasis worked out. */
function readingEmphasis(inline: InlineSpans): InlineSpans {
  return {
    ...inline,
    label(raw, font, measurer, how) {
      const boxes = inline.label?.(raw, font, measurer, how);
      if (boxes || how.markup !== 'markdown') return boxes;
      const source = writeEmphasis(raw);
      if (source === raw) return undefined;
      return this.extract(source, font, measurer) ?? { source, boxes: [] };
    },
  };
}

/** The contexts handed to a diagram, by mermaid's own, so that its layout and its drawing share one. */
const contexts = new WeakMap<RenderContext, RenderContext>();

/** The context of a drawing with the reading of its labels changed; the rest stays as it is, unread. */
function withEmphasis(context: RenderContext): RenderContext {
  if (!context.inline) return context;
  let changed = contexts.get(context);
  if (!changed) {
    changed = Object.defineProperties(
      { ...context },
      { ...Object.getOwnPropertyDescriptors(context), inline: { value: readingEmphasis(context.inline), enumerable: true } },
    );
    contexts.set(context, changed);
  }
  return changed;
}

/** A diagram of mermaid that keeps the plain asterisks and underscores of its labels. */
function keepingMarks<Model, Layout>(plugin: DiagramPlugin<Model, Layout>): DiagramPlugin<Model, Layout> {
  const { layout, render } = plugin;
  return {
    ...plugin,
    ...(layout && { layout: (model: Model, context: RenderContext) => layout.call(plugin, model, withEmphasis(context)) }),
    render: (model, laidOut, context, writer) => render.call(plugin, model, laidOut, withEmphasis(context), writer),
  };
}

/** A diagram of mermaid without its icons. */
function withoutIcons<Model, Layout>(plugin: DiagramPlugin<Model, Layout>): DiagramPlugin<Model, Layout> {
  return {
    ...plugin,
    parse(text, context) {
      const result = plugin.parse(text, context);
      dropIcons(result.model);
      return result;
    },
  };
}

/**
 * The diagrams besides flowcharts that read Markdown, each loaded on first use. The detectors are mermaid's
 * own: they get the text without front matter, directives and comments.
 */
const DIAGRAMS: ExternalDiagram[] = [
  {
    id: 'mindmap',
    detector: (text) => /^\s*mindmap/.test(text),
    loader: async () => {
      const { mindmap } = await import('@mermaid-js/diagram-mindmap');
      return keepingMarks(withoutIcons(mindmap));
    },
  },
  {
    id: 'kanban',
    detector: (text) => /^\s*kanban/.test(text),
    loader: async () => {
      const { kanban } = await import('@mermaid-js/diagram-kanban');
      return keepingMarks(withoutIcons(kanban));
    },
  },
  {
    id: 'class',
    detector: (text) => /^\s*classDiagram/.test(text),
    loader: async () => {
      const { classDiagram } = await import('@mermaid-js/diagram-class');
      return keepingMarks(classDiagram);
    },
  },
  {
    id: 'state',
    detector: (text) => /^\s*stateDiagram/.test(text),
    loader: async () => {
      const { state } = await import('@mermaid-js/diagram-state');
      return keepingMarks(state);
    },
  },
  {
    id: 'er',
    detector: (text) => /^\s*erDiagram/.test(text),
    loader: async () => {
      const { er } = await import('@mermaid-js/diagram-er');
      return keepingMarks(er);
    },
  },
  {
    id: 'requirement',
    detector: (text) => /^\s*requirement(Diagram)?/.test(text),
    loader: async () => {
      const { requirement } = await import('@mermaid-js/diagram-requirement');
      return keepingMarks(requirement);
    },
  },
  {
    id: 'architecture',
    detector: (text) => /^\s*architecture/.test(text),
    loader: async () => {
      const { architecture } = await import('@mermaid-js/diagram-architecture');
      return keepingMarks(architecture);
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
    mermaid.registerPlugins(DIAGRAMS, { replace: true }),
  ]);
  Object.assign(flowchart, keepingMarks(flowchart));
}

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
