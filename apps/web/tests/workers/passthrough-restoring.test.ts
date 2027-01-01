import { limitPassthroughs } from '@/workers/passthrough-restoring';
import { broughtTextAt, limitBroughtText, LONG } from '@/workers/brought-text';
import { MAX_BROUGHT_TEXT } from '@/workers/render-protocol';
import type * as EngineClasses from '../helpers/engine-classes';

jest.mock('asciidoctor', () => ({ __esModule: true, ...jest.requireActual<typeof EngineClasses>('../helpers/engine-classes') }));

const { AbstractNode, Document } = jest.requireMock<typeof EngineClasses>('asciidoctor');
const mark = (index: number): string => `\u{96}${index}\u{97}`;

/** A node with these texts in its table of passthroughs. */
function nodeWith(passthroughs: readonly string[], document?: unknown): InstanceType<typeof AbstractNode> {
  const node = new AbstractNode(document);
  node.passthroughs.push(...passthroughs);
  return node;
}

describe('limitPassthroughs', () => {
  beforeAll(() => {
    limitBroughtText();
    limitPassthroughs();
  });

  it('lets Asciidoctor put back every passthrough, those within others too', async () => {
    const node = nodeWith(['a', `(${mark(0)}${mark(0)})`]);
    expect(await node.restorePassthroughs(`1 ${mark(1)} 2 ${mark(0)} 3`)).toBe('1 (aa) 2 a 3');
    expect(await node.restorePassthroughs('none')).toBe('none');
  });

  it('leaves out one that stands in itself in the table, directly or through another', async () => {
    const node = nodeWith([`a${mark(0)}`, `b${mark(2)}`, `c${mark(1)}`]);
    expect(await node.restorePassthroughs(`${mark(0)} ${mark(1)}`)).toBe('a??pass?? bc??pass??');
  });

  it('leaves out one that comes again when the document has no more room, and shows each once', async () => {
    const document = await new Document({}).parse();
    const long = 'x'.repeat(LONG + 50);
    broughtTextAt({ document }).take(MAX_BROUGHT_TEXT - LONG - long.length);
    expect(await nodeWith(['a', long], document).restorePassthroughs(`${mark(0)}${mark(1)} `.repeat(3))).toBe(`a${long} a${long} ??pass????pass?? `);
    expect(await nodeWith(['b'], document).restorePassthroughs(mark(0))).toBe('b');
    expect(broughtTextAt({ document }).isLeftOut).toBe(true);
  });

  it('leaves out what stands more than ten deep', async () => {
    const node = nodeWith(['a', ...Array.from({ length: 11 }, (_, index) => `.${mark(index)}`)]);
    expect(await node.restorePassthroughs(`${mark(11)} ${mark(9)}`)).toBe(`${'.'.repeat(10)}??pass?? ${'.'.repeat(9)}a`);
  });

  it('starts anew after a passthrough that could not be converted', async () => {
    const node = nodeWith(['fails', `a${mark(0)}`, 'b']);
    await expect(node.restorePassthroughs(mark(1))).rejects.toThrow('Not converted.');
    await expect(node.restorePassthroughs(mark(1))).rejects.toThrow('Not converted.');
    expect(await node.restorePassthroughs(mark(2))).toBe('b');
  });
});
