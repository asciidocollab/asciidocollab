import { loadMermaid } from '@/workers/shims/mermaid-engine';

/** What the real engine draws: the texts of the diagram, and how wide it is. */
async function draw(source: string): Promise<{ texts: string[]; width: number; markup: string }> {
  const mermaid = await loadMermaid();
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', output: { cssVariables: false } });
  const { svg, width } = await mermaid.render('test', source);
  const texts = [...svg.matchAll(/<text\b[^>]*>([\S\s]*?)<\/text>/g)].map(([, text]) =>
    text.replaceAll('</tspan><tspan', '</tspan> <tspan').replaceAll(/<[^>]*>/g, ''),
  );
  return { texts, width, markup: svg };
}

describe('loadMermaid', () => {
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

  it('hands out the same engine every time', async () => {
    expect(await loadMermaid()).toBe(await loadMermaid());
  });
});
