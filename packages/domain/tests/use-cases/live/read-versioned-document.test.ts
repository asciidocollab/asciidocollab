import { CollaborativeDocumentUnavailableError } from '../../../src/errors/content/collaborative-document-unavailable';
import { ReadVersionedDocumentUseCase } from '../../../src/use-cases/live/read-versioned-document';
import { RecordRevisionUseCase } from '../../../src/use-cases/live/record-revision';
import { ALICE, DOCUMENT, liveWorld } from './live-world';

/** A document that said "hello" at the first version and has been changed twice since. */
async function changed() {
  const world = liveWorld();
  world.gateway.seed(DOCUMENT, 'hello');
  const read = new ReadVersionedDocumentUseCase(world);
  const first = await read.execute(DOCUMENT);
  if (!first.success) throw first.error;
  const recordRevision = new RecordRevisionUseCase(world.journal, world.clock);
  for (const [at, insert] of [[5, '!'], [0, '> ']] as const) {
    world.clock.advance(5000);
    world.gateway.type(DOCUMENT, { from: at, to: at }, insert);
    await recordRevision.execute({ document: DOCUMENT, author: ALICE, edits: [{ from: at, to: at, insert, removed: '' }] });
  }
  return { read, version: first.value.version };
}

describe('ReadVersionedDocumentUseCase', () => {
  it('reads the text with the version that covers it, starting the journal at the current time', async () => {
    const world = liveWorld();
    world.gateway.seed(DOCUMENT, 'hello');
    const read = await new ReadVersionedDocumentUseCase(world).execute(DOCUMENT);
    expect(read).toEqual({ success: true, value: { content: 'hello', version: world.clock.now().getTime() } });
  });

  it('closes the open revision, so typing after the read gets a later version', async () => {
    const world = liveWorld();
    world.gateway.seed(DOCUMENT, 'hello');
    const recordRevision = new RecordRevisionUseCase(world.journal, world.clock);
    await world.journal.current(DOCUMENT, world.clock.now());
    world.clock.advance(10);
    world.gateway.type(DOCUMENT, { from: 5, to: 5 }, '!');
    const typed = await recordRevision.execute({ document: DOCUMENT, author: ALICE, edits: [{ from: 5, to: 5, insert: '!', removed: '' }] });
    const read = await new ReadVersionedDocumentUseCase(world).execute(DOCUMENT);
    expect(read).toEqual({ success: true, value: { content: 'hello!', version: typed?.value } });
    world.clock.advance(10);
    const later = await recordRevision.execute({ document: DOCUMENT, author: ALICE, edits: [{ from: 6, to: 6, insert: '?', removed: '' }] });
    expect(later?.value).toBeGreaterThan(typed?.value ?? Number.POSITIVE_INFINITY);
  });

  it('reads again when someone types between the version and the text, so the pair always matches', async () => {
    const world = liveWorld();
    world.gateway.seed(DOCUMENT, 'a');
    const recordRevision = new RecordRevisionUseCase(world.journal, world.clock);
    let typedOnce = false;
    world.gateway.beforeTransact = () => {
      if (typedOnce) return;
      typedOnce = true;
      world.clock.advance(10);
      world.gateway.type(DOCUMENT, { from: 1, to: 1 }, 'b');
      void recordRevision.execute({ document: DOCUMENT, author: ALICE, edits: [{ from: 1, to: 1, insert: 'b', removed: '' }] });
    };
    const read = await new ReadVersionedDocumentUseCase(world).execute(DOCUMENT);
    const current = await world.journal.current(DOCUMENT, world.clock.now());
    expect(read).toEqual({ success: true, value: { content: 'ab', version: current.value } });
  });

  it('answers unavailable when the text keeps changing under every attempt', async () => {
    const world = liveWorld();
    world.gateway.seed(DOCUMENT, '');
    const recordRevision = new RecordRevisionUseCase(world.journal, world.clock);
    world.gateway.beforeTransact = () => {
      world.clock.advance(5);
      void recordRevision.execute({ document: DOCUMENT, author: ALICE, edits: [{ from: 0, to: 0, insert: 'x', removed: '' }] });
      world.clock.advance(2000);
    };
    const read = await new ReadVersionedDocumentUseCase(world).execute(DOCUMENT);
    expect(read).toEqual({ success: false, error: new CollaborativeDocumentUnavailableError() });
  });

  it('waits for exclusive work on the document to finish', async () => {
    const world = liveWorld();
    world.gateway.seed(DOCUMENT, 'before');
    const gate = Promise.withResolvers<void>();
    const holding = world.gateway.exclusive(DOCUMENT, () => gate.promise);
    const reading = new ReadVersionedDocumentUseCase(world).execute(DOCUMENT);
    await new Promise((resolve) => setTimeout(resolve, 5));
    world.gateway.type(DOCUMENT, { from: 0, to: 6 }, 'after');
    gate.resolve();
    await holding;
    const read = await reading;
    expect(read.success && read.value.content).toBe('after');
  });

  describe('at an earlier version', () => {
    it('gives the text as it was then', async () => {
      const { read, version } = await changed();
      expect(await read.execute(DOCUMENT, version)).toEqual({ success: true, value: { content: 'hello', version } });
    });

    it('gives the text and version of now when the journal does not know that one', async () => {
      const { read, version } = await changed();
      const now = await read.execute(DOCUMENT);
      expect(now).toMatchObject({ value: { content: '> hello!' } });
      expect(await read.execute(DOCUMENT, version - 1)).toEqual(now);
    });
  });
});
