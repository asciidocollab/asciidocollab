/**
 * Loads mermaid for every place that draws a diagram, set up for an app that ships no icons.
 *
 * Mermaid leaves room for the icon of a mind map node or a kanban card, and draws its name or a question
 * mark there when it does not have it. Its own parsers say where the icons are, in whichever way they are
 * written, so those are taken out between parsing and layout and the labels sit where they would without.
 */

import type { Mermaid } from 'mermaid';

/** An object without its `icon`. */
function withoutIcon<T extends { readonly icon?: unknown }>({ icon: _icon, ...rest }: T): Omit<T, 'icon'> {
  return rest;
}

/** The mind map diagram of mermaid, loaded on first use. */
async function loadMindmap() {
  const { mindmap } = await import('@mermaid-js/diagram-mindmap');
  const parse: typeof mindmap.parse = (text, context) => {
    const result = mindmap.parse(text, context);
    return { ...result, model: { ...result.model, nodes: result.model.nodes.map(withoutIcon) } };
  };
  return { ...mindmap, parse };
}

/** The kanban diagram of mermaid, loaded on first use. */
async function loadKanban() {
  const { kanban } = await import('@mermaid-js/diagram-kanban');
  const parse: typeof kanban.parse = (text, context) => {
    const result = kanban.parse(text, context);
    return { ...result, model: { ...result.model, items: result.model.items.map(withoutIcon) } };
  };
  return { ...kanban, parse };
}

let setup: { readonly mermaid: Mermaid; readonly done: Promise<void> } | undefined;

/**
 * Loads mermaid, and sets it up before anybody draws with it. A failure is not remembered, so the next
 * diagram tries again.
 *
 * @returns The engine, which draws mind maps and kanban boards without icons.
 * @throws {Error} When mermaid cannot be loaded, for example without a connection.
 */
export async function loadMermaid(): Promise<Mermaid> {
  const { default: mermaid } = await import('mermaid');
  if (setup?.mermaid !== mermaid) {
    // The detectors are mermaid's own: they get the text without front matter, directives and comments.
    const done = mermaid.registerPlugins(
      [
        { id: 'mindmap', detector: (text) => /^\s*mindmap/.test(text), loader: loadMindmap },
        { id: 'kanban', detector: (text) => /^\s*kanban/.test(text), loader: loadKanban },
      ],
      { replace: true },
    );
    setup = { mermaid, done };
  }
  try {
    await setup.done;
  } catch (error) {
    setup = undefined;
    throw error;
  }
  return mermaid;
}
