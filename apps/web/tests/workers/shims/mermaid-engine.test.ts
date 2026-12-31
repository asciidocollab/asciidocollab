import { buildPreviewMermaidConfig } from '@/workers/shims/mermaid';
import { drawMermaid } from '@/workers/shims/mermaid-engine';

/** The text between the tags. */
function withoutTags(markup: string): string {
  return markup
    .split('<')
    .map((piece, index) => (index === 0 ? piece : piece.slice(piece.indexOf('>') + 1)))
    .join('');
}

/** What the real engine draws: the texts of the diagram, and how wide it is. */
async function draw(source: string): Promise<{ texts: string[]; width: number; markup: string }> {
  const svg = await drawMermaid('test', source, buildPreviewMermaidConfig());
  const width = Number(/viewBox="\S+ \S+ (\S+)/.exec(svg)?.[1]);
  const texts = [...svg.matchAll(/<text\b[^>]*>([\S\s]*?)<\/text>/g)].map(([, text]) =>
    withoutTags(text.replaceAll('</tspan><tspan', '</tspan> <tspan')),
  );
  return { texts, width, markup: svg };
}

describe('drawMermaid', () => {
  it.each([
    ['a mind map', 'mindmap\n  A\n  ::icon(fa fa-book)', 'mindmap\n  A'],
    ['a mind map after a directive on the same line', '%%{init: {"theme":"dark"}}%% mindmap\n  A\n  ::icon(fa fa-book)', '%%{init: {"theme":"dark"}}%% mindmap\n  A'],
    ['a mind map below its settings', '---\ntitle: T\n---\nmindmap\n  A\n  ::icon(mdi mdi-fire) %% later', '---\ntitle: T\n---\nmindmap\n  A'],
    ['a kanban board', 'kanban\n  todo[To do]\n    a[Card]\n    ::icon(mdi mdi-check)', 'kanban\n  todo[To do]\n    a[Card]'],
    ['kanban card data', 'kanban\n  todo[To do]\n    a[Card]@{ icon: mdi-check, priority: High }', 'kanban\n  todo[To do]\n    a[Card]@{ priority: High }'],
    ['kanban card data over several lines', 'kanban\n  todo[To do]\n    a[Card]@{\n      icon: mdi-check\n      ticket: T-1\n    }', 'kanban\n  todo[To do]\n    a[Card]@{\n      ticket: T-1\n    }'],
  ])('draws %s as if it had no icons', async (_name, withIcons, without) => {
    const drawn = await draw(withIcons);
    const expected = await draw(without);

    expect(drawn.texts).toEqual(expected.texts);
    expect(drawn.width).toBe(expected.width);
    expect(drawn.markup).not.toContain('-icon"');
  });

  it('keeps a line of a label that reads like an icon', async () => {
    const { texts } = await draw('mindmap\n  A["one\n  ::icon(fa x)\n  two"]');

    expect(texts).toEqual(['one ::icon(fa x) two']);
  });

  it('draws the other diagrams as mermaid does', async () => {
    const { texts } = await draw('flowchart LR\n  A[Start] --> B[End]');

    expect(texts).toEqual(['Start', 'End']);
  });

  it('leaves the icons out of the first diagram of a page, whichever it is', async () => {
    jest.resetModules();
    const fresh = await import('@/workers/shims/mermaid-engine');
    const source = 'kanban\n  todo[To do]\n    a[Card]@{ icon: mdi-check }';
    const drawings = await Promise.all(['one', 'two'].map((id) => fresh.drawMermaid(id, source, {})));

    for (const svg of drawings) expect(svg).not.toContain('kanban-icon');
  });

  it('tries again after a failed load', async () => {
    jest.resetModules();
    const registerPlugins = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const render = jest.fn().mockResolvedValue({ svg: '<svg></svg>' });
    jest.doMock('mermaid', () => ({ __esModule: true, default: { registerPlugins, initialize: jest.fn(), render } }));
    const fresh = await import('@/workers/shims/mermaid-engine');

    await expect(fresh.drawMermaid('test', 'mindmap', {})).rejects.toThrow('offline');
    await expect(fresh.drawMermaid('test', 'mindmap', {})).resolves.toBe('<svg></svg>');
    jest.dontMock('mermaid');
  });

  it.each([
    ['class diagram', 'classDiagram\n  class A["a **b** c"]\n  A --> B : uses **b**\n  note for A "a **b**"'],
    ['swimlane diagram', 'swimlane-beta\n  subgraph s["a **b** c"]\n    A[x]\n  end'],
    ['state diagram', 'stateDiagram-v2\n  s1: a **b** c'],
    ['entity diagram', 'erDiagram\n  A["a **b** c"]'],
    ['requirement diagram', 'requirementDiagram\n  requirement r {\n    id: 1\n    text: "a **b** c"\n  }'],
    ['mind map', 'mindmap\n  a **b** c'],
    ['kanban board', 'kanban\n  todo[a **b** c]'],
  ])('reads Markdown in the labels of a %s', async (_name, source) => {
    const { texts } = await draw(source);

    expect(texts.join(' ')).toMatch(/\bb\b/);
    expect(texts.join(' ')).not.toContain('*');
  });

  it.each([
    ['class member', 'classDiagram\n  class A{\n    +f(*args, **kwargs)\n  }', '+f(*args, **kwargs)'],
    ['private class member', 'classDiagram\n  class A {\n    - _name : String\n  }', '- _name : String'],
    ['class label', 'classDiagram\n  class A["f(int *p, int *q)"]', 'f(int *p, int *q)'],
    ['class relation', 'classDiagram\n  A "*" --> "1..*" B : f(*a, *b)', 'f(*a, *b)'],
    ['state', 'stateDiagram-v2\n  s1: f(*a, *b)', 'f(*a, *b)'],
    ['entity', 'erDiagram\n  A["f(*a, *b)"]', 'f(*a, *b)'],
    ['requirement', 'requirementDiagram\n  requirement r {\n    id: 1\n    text: "f(*a, *b)"\n  }', 'Text: f(*a, *b)'],
    ['mind map', 'mindmap\n  A["f(*a, *b)"]', 'f(*a, *b)'],
    ['kanban', 'kanban\n  todo[To do]\n    a["f(*a, *b)"]', 'f(*a, *b)'],
    ['class type', 'classDiagram\n  class Map~K*, V*~', 'Map&lt;K*, V*&gt;'],
    ['class annotation', 'classDiagram\n  class A {\n    <<f *a, *b>>\n  }', '«f *a, *b»'],
    ['class note', String.raw`classDiagram
  note "f(*a, *b)\nx * y"`, 'f(*a, *b) x * y'],
    ['state that begins with a minus', 'stateDiagram-v2\n  s1: - 5 V', '- 5 V'],
    ['relation that begins with a dash', 'erDiagram\n  A ||--o{ B : "- has"', '- has'],
    ['entity attribute', 'erDiagram\n  A {\n    string _user_id\n  }', '_user_id'],
    ['group of entities', 'erDiagram\n  subgraph s["f(*a, *b)"]\n    A\n  end', 'f(*a, *b)'],
    ['swimlane', 'swimlane-beta\n  subgraph s[Lane]\n    A["f(*a, *b)"]\n  end', 'f(*a, *b)'],
    ['flowchart label in Markdown', 'flowchart LR\n  A["`f(*a, *b)`"]', 'f(*a, *b)'],
    ['architecture service', 'architecture-beta\n  service a(server)["f(*a, *b)"]', 'f(*a, *b)'],
    ['block', 'block-beta\n  a["`f(*a, *b)`"]', 'f(*a, *b)'],
    ['sequence message', 'sequenceDiagram\n  A->>B: "`f(*a, *b)`"', 'f(*a, *b)'],
    ['timeline', 'timeline\n  2026 : "`f(*a, *b)`"', 'f(*a, *b)'],
    ['title', '---\ntitle: "\\"`f(*a, *b)`\\""\n---\nflowchart LR\n  A', 'f(*a, *b)'],
    ['ZenUML comment', 'zenuml\n  // f(*a, *b)\n  A.run()', 'f(*a, *b)'],
    ['label with inline code', 'stateDiagram-v2\n  s1: call `f(*args, **kwargs)`', 'call  f(*args, **kwargs)'],
    ['label that is no Markdown', '---\nconfig:\n  class:\n    markdownAlwaysOn: false\n---\nclassDiagram\n  class A{\n    +f(*args)\n  }', '+f(*args)'],
  ])('keeps the marks that are no emphasis in a %s', async (_name, source, expected) => {
    const { texts } = await draw(source);

    expect(texts).toContain(expected);
  });

  it.each([
    ['*', '* one\n    * two'],
    ['-', '- one\n    - two'],
  ])('draws a list written with %s', async (_mark, list) => {
    const { texts } = await draw(`mindmap\n  A["\`${list}\`"]`);

    expect(texts.join(' ')).toBe('• one ◦ two');
  });

  it.each([String.raw`\n`, '<br>'])('draws a list in a class note when its lines are separated by %s', async (end) => {
    const { texts } = await draw(`classDiagram\n  note "- one${end}- two"`);

    expect(texts.join(' ')).toBe('• one • two');
  });

  it('keeps an entity with an asterisk in its name inside its group', async () => {
    const { markup } = await draw('erDiagram\n  subgraph s[Shop]\n    "Order *"\n  end');
    const { markup: plain } = await draw('erDiagram\n  subgraph s[Shop]\n    "Order +"\n  end');

    expect(markup.replaceAll('*', '+')).toBe(plain);
  });

  it('still draws a relation between names with asterisks', async () => {
    const { markup } = await draw(
      'requirementDiagram\n  requirement "a *b, *c" {\n    id: 1\n  }\n  element e {\n    type: x\n  }\n  e - satisfies -> "a *b, *c"',
    );

    expect(markup).toContain('satisfies');
    expect(markup).toContain('a *b, *c');
  });

  it('draws the hand-drawn look where a diagram asks for it', async () => {
    const { markup } = await draw('flowchart LR\n  A --> B');
    const { markup: sketched } = await draw('---\nconfig:\n  look: handDrawn\n---\nflowchart LR\n  A --> B');

    expect(markup.match(/<rect/g)).toHaveLength(2);
    expect(sketched).not.toContain('<rect');
    expect(sketched.length).toBeGreaterThan(2 * markup.length);
  });

  it('draws a Markdown label without marks', async () => {
    const { texts } = await draw('flowchart LR\n  A["`plain words`"]');

    expect(texts).toEqual(['plain words']);
  });

  it('draws emphasis over a line end', async () => {
    const { markup } = await draw('flowchart LR\n  A["`**one\ntwo** three`"]');

    expect(markup).not.toContain('*');
    expect(markup.match(/font-weight="bold">(?:one|two)</g)).toHaveLength(2);
  });

  it.each(['dark', 'neo-dark', 'redux-dark'])('draws the %s theme on its own background', async (theme) => {
    const { markup } = await draw(`---\nconfig:\n  theme: ${theme}\n---\nsequenceDiagram\n  A->>B: x`);

    const [, x, y, width, height] = /viewBox="(\S+) (\S+) (\S+) (\S+)"/.exec(markup) ?? [];
    expect(markup).toMatch(
      new RegExp(`^<svg[^>]*><rect class="adc-backdrop" x="${x}" y="${y}" width="${width}" height="${height}" fill="#[0-3][^"]*"/><g`),
    );
    expect(markup.match(/adc-backdrop/g)).toHaveLength(1);
  });

  it.each([
    ['one', 'mermaid inner["Detail"] {\nsequenceDiagram\n  A->>B: hi\n}'],
    ['one in another', 'mermaid inner {\nflowchart LR\n  Y\n  mermaid deep {\n  sequenceDiagram\n    A->>B: hi\n  }\n}'],
  ])('keeps a dark background behind everything when the diagram holds %s', async (_name, inner) => {
    const markup = await drawMermaid('test', `flowchart LR\n  X --> inner\n${inner}`, buildPreviewMermaidConfig('dark'));

    expect(markup).toContain('>hi<');
    expect(markup).toMatch(/^<svg[^>]*><rect class="adc-backdrop"/);
    expect(markup.match(/adc-backdrop/g)).toHaveLength(1);
  });

  it.each(['default', 'forest', 'neutral'])('leaves the page behind the %s theme', async (theme) => {
    const { markup } = await draw(`---\nconfig:\n  theme: ${theme}\n---\nsequenceDiagram\n  A->>B: x`);

    expect(markup).not.toContain('adc-backdrop');
  });

  it('keeps the settings of diagrams that are drawn at the same time apart', async () => {
    const source = 'flowchart LR\n  A[img] --> B';
    const alone = [await drawMermaid('test', source, buildPreviewMermaidConfig('dark')), await drawMermaid('test', source, buildPreviewMermaidConfig('forest'))];
    const together = await Promise.all(['dark', 'forest'].map((theme) => drawMermaid('test', source, buildPreviewMermaidConfig(theme))));

    expect(together).toEqual(alone);
  });

  it('draws with the settings of a configuration file, which come before the theme and after those of the diagram', async () => {
    const source = 'flowchart LR\n  A --> B';
    const look = (theme?: string, config?: object, text = source): Promise<string> =>
      drawMermaid('test', text, buildPreviewMermaidConfig(theme, config && JSON.stringify(config)));
    const plain = await look();
    const forest = await look('forest');

    expect(await look('dark', { theme: 'forest' })).toBe(forest);
    expect(await look(undefined, { theme: 'forest' }, `%%{init: {"theme": "dark"}}%%\n${source}`)).not.toContain('#cde498');
    expect(await look(undefined, { theme: 'base', themeVariables: { primaryColor: '#fedcba' } })).toContain('#fedcba');
    expect(await look(undefined, { theme: 'no such theme', flowchart: 3, unknown: {} })).toContain('</svg>');
    // No diagram keeps the settings of the one before it.
    expect(await look()).toBe(plain);
  });

  it('draws every theme, and lets the diagram choose another one', async () => {
    const source = 'sequenceDiagram\n  A->>B: x';
    const names = ['default', 'base', 'dark', 'forest', 'neutral', 'neo', 'neo-dark', 'redux', 'redux-dark', 'redux-color', 'redux-dark-color', 'classic', 'classic-dark'];
    const drawings = new Set<string>();
    for (const name of names) {
      const drawing = await drawMermaid('test', source, buildPreviewMermaidConfig(name));
      drawings.add(drawing);
      const chosen = await drawMermaid('test', `---\nconfig:\n  theme: ${name}\n---\n${source}`, buildPreviewMermaidConfig('forest'));
      expect(chosen.replaceAll(/ data-ast="[^"]*"/g, '')).toBe(drawing.replaceAll(/ data-ast="[^"]*"/g, ''));
    }

    expect(drawings.size).toBe(names.length);
  });
});
