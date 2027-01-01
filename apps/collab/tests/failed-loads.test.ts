import type { Document, Extension } from '@hocuspocus/server';
import { PersistenceExtension } from '../src/extensions/persistence';
import { createCollabServer } from '../src/server';
import { persistedDocumentFixture } from './helpers/persisted-document';

const ROOM = '770e8400-e29b-41d4-a716-446655440003/11111111-e29b-41d4-a716-446655440111';

const refuse = async () => {
  throw new Error('refused');
};

/** How many timers of this process are running. */
const timers = () => process.getActiveResourcesInfo().filter((resource) => resource === 'Timeout').length;

/** Everything that still listens to a document or to the presence of people in it. */
const observersOf = (document: Document) =>
  [document, document.awareness].reduce((count, { _observers: { size } }) => count + size, 0);

describe('a document that is refused while it is loaded', () => {
  it.each<[string, Extension[]]>([
    ['by the first extension', [{ onLoadDocument: refuse }]],
    ['by one that goes before all others', [{ priority: 5000, onLoadDocument: refuse }]],
    ['by a later one', [{ onLoadDocument: async () => undefined }, { onLoadDocument: refuse }]],
    ['once it is loaded', [{ afterLoadDocument: refuse }]],
    ['before it is made', [{ onCreateDocument: refuse }]],
  ])('leaves no timer and no observer when that is %s', async (_when, extensions) => {
    const { hocuspocus } = await createCollabServer({ port: 0 }, extensions, { get: async () => null, set: async () => undefined });
    const made: Document[] = [];
    hocuspocus.configuration.extensions.unshift({ onLoadDocument: async ({ document }) => { made.push(document); } });
    const before = timers();

    for (let load = 0; load < 5; load += 1) await expect(hocuspocus.openDirectConnection(ROOM)).rejects.toThrow('refused');

    expect(timers()).toBe(before);
    expect(made.map((document) => observersOf(document))).toEqual(made.map(() => 0));
    expect(hocuspocus.documents.size).toBe(0);
  });

  it('leaves none when the record of the document is gone', async () => {
    const fixture = await persistedDocumentFixture();
    try {
      await fixture.deleteDocument();
      const load = jest.spyOn(PersistenceExtension.prototype, 'onLoadDocument');
      const before = timers();
      await expect(fixture.server.hocuspocus.openDirectConnection(fixture.roomName)).rejects.toThrow('is deleted');
      expect(load).toHaveBeenCalledTimes(1);
      expect(timers()).toBe(before);
    } finally {
      await fixture.cleanup();
    }
  });
});
