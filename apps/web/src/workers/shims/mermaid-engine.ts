/**
 * Loads mermaid for every place that draws a diagram, set up so that a diagram says what its author wrote.
 *
 * Both changes are made to what mermaid's own parsers read, before it is laid out, so nothing here has to
 * know how a diagram is written:
 * - We ship no icons. For one on a mind map node or a kanban card mermaid would leave room, and draw its
 *   name or a question mark there.
 * - Where labels are Markdown, mermaid drops some asterisks that are no emphasis.
 */

import type { ExternalDiagram, Mermaid } from 'mermaid';

import { escapePlainAsterisks } from './plain-asterisks';

/** Does the same to a value of a parsed diagram and to everything inside it. */
function visit(value: unknown, change: (holder: object, key: string, held: unknown) => void): void {
  if (typeof value !== 'object' || value === null) return;
  for (const [key, held] of Object.entries(value)) {
    change(value, key, held);
    visit(held, change);
  }
}

/** Escapes the plain asterisks in the fields of a parsed diagram that have one of the given names. */
function keepAsterisks(model: unknown, fields: readonly string[]): void {
  visit(model, (holder, key, held) => {
    if (!fields.includes(key)) return;
    if (typeof held === 'string') Reflect.set(holder, key, escapePlainAsterisks(held));
    if (Array.isArray(held)) {
      Reflect.set(holder, key, held.map((line: unknown) => (typeof line === 'string' ? escapePlainAsterisks(line) : line)));
    }
  });
}

/** Takes the icons out of a parsed diagram. */
function dropIcons(model: unknown): void {
  visit(model, (holder, key) => {
    if (key === 'icon') Reflect.deleteProperty(holder, key);
  });
}

/** A diagram of mermaid with a change to what its parser read. */
function adapted<Context, Result extends { readonly model: unknown }, Plugin extends object>(
  plugin: Plugin & { readonly parse: (text: string, context: Context) => Result },
  change: (model: unknown) => void,
) {
  return {
    ...plugin,
    parse(text: string, context: Context): Result {
      const result = plugin.parse(text, context);
      change(result.model);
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
      return adapted(mindmap, (model) => {
        dropIcons(model);
        keepAsterisks(model, ['label']);
      });
    },
  },
  {
    id: 'kanban',
    detector: (text) => /^\s*kanban/.test(text),
    loader: async () => {
      const { kanban } = await import('@mermaid-js/diagram-kanban');
      return adapted(kanban, (model) => {
        dropIcons(model);
        keepAsterisks(model, ['label', 'ticket', 'assigned']);
      });
    },
  },
  {
    id: 'class',
    detector: (text) => /^\s*classDiagram/.test(text),
    loader: async () => {
      const { classDiagram } = await import('@mermaid-js/diagram-class');
      return adapted(classDiagram, (model) => {
        keepAsterisks(model, ['label', 'text', 'multiplicity', 'name', 'parameters', 'returnType']);
      });
    },
  },
  {
    id: 'state',
    detector: (text) => /^\s*stateDiagram/.test(text),
    loader: async () => {
      const { state } = await import('@mermaid-js/diagram-state');
      return adapted(state, (model) => keepAsterisks(model, ['label', 'text', 'descriptions']));
    },
  },
  {
    id: 'er',
    detector: (text) => /^\s*erDiagram/.test(text),
    loader: async () => {
      const { er } = await import('@mermaid-js/diagram-er');
      return adapted(er, (model) => keepAsterisks(model, ['label', 'alias', 'comment', 'name']));
    },
  },
  {
    id: 'requirement',
    detector: (text) => /^\s*requirement(Diagram)?/.test(text),
    loader: async () => {
      const { requirement } = await import('@mermaid-js/diagram-requirement');
      return adapted(requirement, (model) => {
        keepAsterisks(model, ['text', 'requirementId', 'docRef', 'type', 'name', 'src', 'dst']);
      });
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
    setup = { mermaid, done: mermaid.registerPlugins(DIAGRAMS, { replace: true }) };
  }
  try {
    await setup.done;
  } catch (error) {
    setup = undefined;
    throw error;
  }
  return mermaid;
}
