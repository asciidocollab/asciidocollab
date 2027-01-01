/** `chapter-in-its-book.test.ts` has the same with the installed Asciidoctor. */
import type { Document } from 'asciidoctor';
import type { RenderPlace } from '@/workers/render-protocol';
import { TextAttributes } from '@/workers/text-attributes';

type Process = (document: Document) => Document;

/** What Asciidoctor runs once it has read a document. */
const mockProcesses: Process[] = [];

jest.mock('asciidoctor', () => ({
  Extensions: {
    create: () => ({
      treeProcessor(define: (this: { process: (run: Process) => void }) => void) {
        define.call({ process: (run) => mockProcesses.push(run) });
      },
    }),
  },
}));

/** Goes with a document from the end of its reading to its page, and tells what early text and other text find. */
function textsOf(place: Partial<RenderPlace> | undefined, own: Record<string, string>): { early: Record<string, string>; text: Record<string, string> } {
  mockProcesses.length = 0;
  const attributes = new Map(Object.entries(own));
  const document = {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
  } as unknown as Document;
  const changes = new TextAttributes(place);
  expect('extension_registry' in changes.options).toBe(mockProcesses.length > 0);
  for (const run of mockProcesses) run(document);
  const early = Object.fromEntries(attributes);
  changes.applyTo(document);
  return { early, text: Object.fromEntries(attributes) };
}

describe('the attributes of the text of an included file', () => {
  it('are those of the file where it is included nowhere', () => {
    expect(textsOf(undefined, { a: '1' })).toEqual({ early: { a: '1' }, text: { a: '1' } });
  });

  it('are set and unset for the text alone', () => {
    const place = { inText: { a: { before: '1', after: null }, b: { before: null, after: '2' } } };
    expect(textsOf(place, { a: '1' })).toEqual({ early: { a: '1' }, text: { b: '2' } });
  });

  it('are others for early text, which the rest does not find', () => {
    const place = { inTextReadEarly: { a: { before: '1', after: null }, b: { before: null, after: '2' } } };
    expect(textsOf(place, { a: '1' })).toEqual({ early: { b: '2' }, text: { a: '1' } });
  });

  it('hold none of the characters that Asciidoctor has for itself', () => {
    const change = { a: { before: null, after: 'x\u{96}' }, b: { before: '\u{97}', after: null } };
    expect(textsOf({ inText: change }, { b: '\u{95}' })).toEqual({ early: { b: '\u{95}' }, text: { a: 'x\u{95}' } });
    expect(textsOf({ inTextReadEarly: change }, {}).early).toEqual({ a: 'x\u{95}' });
  });

  it('are what the file has set itself', () => {
    const change = { a: { before: '1', after: '2' } };
    expect(textsOf({ inText: change, inTextReadEarly: change }, { a: 'own' })).toEqual({ early: { a: 'own' }, text: { a: 'own' } });
  });
});
