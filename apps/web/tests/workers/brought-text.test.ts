import { attributeOf, broughtTextAt, leavesTextOut, limitBroughtText, LONG } from '@/workers/brought-text';
import { MAX_BROUGHT_TEXT } from '@/workers/render-protocol';
import type * as EngineClasses from '../helpers/engine-classes';

jest.mock('asciidoctor', () => ({ __esModule: true, ...jest.requireActual<typeof EngineClasses>('../helpers/engine-classes') }));

const { AbstractBlock, AbstractNode, Document, Inline, Section } = jest.requireMock<typeof EngineClasses>('asciidoctor');
const SHORT_VALUE = 'x'.repeat(LONG);
const LONG_VALUE = 'x'.repeat(LONG + 1);

beforeAll(() => limitBroughtText());

async function read(attributes: Record<string, unknown>, around?: InstanceType<typeof Document>): Promise<InstanceType<typeof Document>> {
  return new Document(attributes, around).parse();
}

/** Leaves room for so many characters. */
function fill(document: InstanceType<typeof Document>, room = 0): void {
  broughtTextAt({ document }).take(MAX_BROUGHT_TEXT - room);
}

describe('the values of a document', () => {
  it('are what they were set to while there is room', async () => {
    const document = await read({ a: LONG_VALUE, short: 's', number: 1 });
    fill(document, LONG_VALUE.length);
    expect([document.attributes['a'], document.attributes['short'], document.attributes['number'], document.attributes['none']]).toEqual([LONG_VALUE, 's', 1, undefined]);
    expect(leavesTextOut(document)).toBe(false);
  });

  it('are their names once there is no room for a long one, which the document tells', async () => {
    const document = await read({ a: LONG_VALUE, short: SHORT_VALUE });
    document._counters = null;
    fill(document, LONG_VALUE.length);
    expect([1, 2].map(() => document.attributes['a'])).toEqual([LONG_VALUE, '{a}']);
    expect(document.attributes['short']).toBe(SHORT_VALUE);
    expect(leavesTextOut(document)).toBe(true);
  });

  it('can be set as before', async () => {
    const document = await read({});
    document.attributes['a'] = LONG_VALUE;
    expect(Object.keys(document.attributes)).toEqual(['a']);
    fill(document);
    expect(document.attributes['a']).toBe(LONG_VALUE);
    expect(document.attributes['a']).toBe('{a}');
  });

  it('count for a counter that keeps a value of its own', async () => {
    const document = new Document({});
    document._counters = { a: LONG_VALUE };
    await document.parse();
    fill(document);
    expect(document._counters['a']).toBe('{a}');
  });

  it('do not count while they are copied', async () => {
    const document = await read({ a: LONG_VALUE, b: LONG_VALUE });
    fill(document);
    expect({ ...document.attributes }).toEqual({ a: LONG_VALUE, b: LONG_VALUE });
    expect(leavesTextOut(document)).toBe(false);
    expect(Object.keys(document.attributes)).toEqual(['a', 'b']);
    expect([document.attributes['b'], document.attributes['a']]).toEqual(['{b}', '{a}']);
  });

  it('count in the cell of a table with those of the document around it', async () => {
    const document = await read({});
    const cell = await read({ a: LONG_VALUE }, document);
    fill(document);
    expect(cell.attributes['a']).toBe('{a}');
    expect(leavesTextOut(document)).toBe(true);
  });

  it('have the room that the document is loaded with, in the cells of its tables too', async () => {
    const document = await new Document({ a: LONG_VALUE }, null, { max_brought_text: MAX_BROUGHT_TEXT + 2 * LONG_VALUE.length }).parse();
    const cell = await read({ b: LONG_VALUE }, document);
    fill(document);
    expect([document.attributes['a'], cell.attributes['b']]).toEqual([LONG_VALUE, LONG_VALUE]);
    expect(leavesTextOut(document)).toBe(false);
    expect([document.attributes['a'], cell.attributes['b']]).toEqual(['{a}', '{b}']);
  });

  it('neither count nor are left out where they are read for no text', async () => {
    const document = await read({ a: LONG_VALUE });
    fill(document, LONG_VALUE.length);
    expect([1, 2, 3].map(() => attributeOf(document, 'a'))).toEqual([LONG_VALUE, LONG_VALUE, LONG_VALUE]);
    expect(leavesTextOut(document)).toBe(false);
    expect([1, 2].map(() => document.attributes['a'])).toEqual([LONG_VALUE, '{a}']);
    expect(attributeOf(document, 'a')).toBe(LONG_VALUE);
    expect(attributeOf(new Document({ a: LONG_VALUE }), 'a')).toBe(LONG_VALUE);
  });

  it('count once where a document is read again, and anew in another document', async () => {
    const document = await read({ a: LONG_VALUE });
    fill(document, 2 * LONG_VALUE.length);
    await document.parse();
    expect([1, 2, 3].map(() => document.attributes['a'])).toEqual([LONG_VALUE, LONG_VALUE, '{a}']);
    const other = await read({ a: LONG_VALUE });
    expect(other.attributes['a']).toBe(LONG_VALUE);
  });
});

describe('the text a cross reference shows', () => {
  it.each([['a block', AbstractBlock], ['a section', Section], ['an anchor in a text', Inline]])('is there for %s while there is room, and always when it is short', async (_, Target) => {
    const document = await read({});
    fill(document, LONG_VALUE.length);
    expect([await new Target(document, LONG_VALUE).xreftext(), await new Target(document, LONG_VALUE).xreftext()]).toEqual([LONG_VALUE, null]);
    expect(await new Target(document, SHORT_VALUE).xreftext()).toBe(SHORT_VALUE);
    expect(await new Target(document).xreftext()).toBeNull();
    expect(leavesTextOut(document)).toBe(true);
  });
});

describe('broughtTextAt', () => {
  it('is a count of its own for a node without a document that is read', () => {
    expect(broughtTextAt(new AbstractNode()).isLeftOut).toBe(false);
    expect(broughtTextAt(new AbstractNode(new Document({}))).isLeftOut).toBe(false);
    expect(leavesTextOut(new Document({}))).toBe(false);
  });
});

it('says so when Asciidoctor has one of the methods no more', () => {
  Reflect.deleteProperty(Document.prototype, 'parse');
  expect(() => limitBroughtText()).toThrow('Asciidoctor has no parse in Document');
});
