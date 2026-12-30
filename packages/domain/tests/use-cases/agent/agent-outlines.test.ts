import { AgentGrant, AgentOutlines } from '../../../src';
import type { AgentOutlinesDependencies, KeptOutline } from '../../../src';
import { InMemoryFileNodeRepository } from '../../ports/file-tree/in-memory-file-node.repository';
import { InMemoryProjectRenderConfigRepository } from '../../ports/project/in-memory-project-render-config.repository';
import { GRANT, readWorld } from './agent-read-world';
import { fileOf } from './outline-world';

/** Asks for the outline of a file whose sections have been worked out already. */
async function outlineOf(sections: KeptOutline['sections'], text: string) {
  const kept: AgentOutlinesDependencies['kept'] = {
    outlineOf: async () => ({ success: true, value: { sections, included: [], unread: [], mayMissTitles: false, token: '', linesRead: 0 } }),
    give: () => undefined,
    givenTo: () => null,
  };
  const world = await readWorld();
  const grant = await world.grants.findById(GRANT);
  if (!(grant instanceof AgentGrant)) throw new Error('no grant');
  const outlines = new AgentOutlines({ kept, fileNodes: new InMemoryFileNodeRepository(), renderConfigs: new InMemoryProjectRenderConfigRepository(), renderAttributes: () => new Map() });
  const ends = jest.spyOn(Array.prototype, 'findIndex');
  const copies = jest.spyOn(Array.prototype, 'slice');
  try {
    const outline = await outlines.outlineOf(grant, fileOf(1, 'main.adoc'), text);
    if (!outline.success) throw outline.error;
    return { sections: outline.value.sections, searches: ends.mock.calls.length + copies.mock.calls.length };
  } finally {
    ends.mockRestore();
    copies.mockRestore();
  }
}

const heading = (line: number, level: number) => ({ line, level, title: `T${line}`, shownTitle: `T${line}`, id: `t${line}`, isShown: true });

describe('AgentOutlines', () => {
  it('ends a section above the next title at its level or a higher one', async () => {
    const levels = [0, 1, 2, 1, 5, 2, 0];
    const { sections } = await outlineOf(levels.map((level, index) => heading(index + 1, level)), 'x\n'.repeat(7));
    expect(sections.map(({ lines }) => [lines.from, lines.to])).toEqual([[1, 6], [2, 3], [3, 3], [4, 6], [5, 5], [6, 6], [7, 8]]);
  });

  it.each([
    [[1, 6, 7, 8, 6, 2], [[1, 6], [2, 4], [3, 4], [4, 4], [5, 5], [6, 6]]],
    [[7, 8, 0, 1_000_000_000, 6], [[1, 2], [2, 2], [3, 5], [4, 4], [5, 5]]],
  ])('ends sections at levels %j where a higher title follows, however deep they are', async (levels, expected) => {
    const { sections } = await outlineOf(levels.map((level, index) => heading(index + 1, level)), 'x\n'.repeat(levels.length - 1));
    expect(sections.map(({ level, lines }) => [level, lines.from, lines.to])).toEqual(expected.map((lines, index) => [levels[index], ...lines]));
  });

  it('gives a title moved above the top level that of a part', async () => {
    const { sections } = await outlineOf([heading(1, -1), heading(2, 0)], 'a\nb');
    expect(sections.map(({ level, lines }) => [level, lines.to])).toEqual([[0, 1], [0, 2]]);
  });

  it('looks at every title once', async () => {
    const { searches } = await outlineOf(Array.from({ length: 500 }, (_, index) => heading(index + 1, 1)), 'x\n'.repeat(500));
    expect(searches).toBeLessThan(50);
  });
});
