import { fileStays } from '../helpers/file-stays';
import { FilePath, type FileStamp, type LiveDocumentKey } from '@asciidocollab/domain';
import { YjsLiveDocumentGateway } from '../../src/yjs-live-document-gateway';
import { textWorld } from '../helpers/text-world';

/** What a file system can leave out when it says which bytes a file holds. */
type Fault = 'none' | 'young stamps are trusted' | 'only the size is told';

/**
 * People type and leave, git takes and leaves the files, and files are saved some other way, on a disk whose clock ticks
 * every one and a half seconds. After each step somebody who keeps the texts asks what is new.
 *
 * @param seed - What the steps depend on.
 * @param fault - What is wrong with the stamps.
 * @returns How often a kept text was not that of the document, and how many texts were not sent again.
 */
async function session(seed: number, fault: Fault): Promise<{ stale: number; notSent: number }> {
  let state = seed;
  const dice = (sides: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * sides);
  };
  const world = await textWorld();
  try {
    let now = 1_000_000;
    world.clock.now = () => now;
    const changed = new Map<string, number>();
    const stampOf = (key: string, bytes: Buffer | null): FileStamp | null => {
      if (bytes === null) return null;
      const at = changed.get(key) ?? 0;
      const value = fault === 'only the size is told' ? `${bytes.length}` : `${bytes.length}.${Math.floor(at / 1500)}`;
      return { value, changedAt: fault === 'none' ? at : 0, size: 1 };
    };
    const { files, states } = world;
    const [write, save] = [files.write.bind(files), states.save.bind(states)];
    files.write = async (projectId, at, bytes) => { changed.set(at.value, now); await write(projectId, at, bytes); };
    states.save = async (projectId, id, bytes) => { changed.set(id.value, now); await save(projectId, id, bytes); };
    files.stamp = async (projectId, at) => stampOf(at.value, await files.read(projectId, at));
    states.stamp = async (projectId, id) => stampOf(id.value, await states.load(projectId, id));

    const gateway = new YjsLiveDocumentGateway(world.server.hocuspocus, states, fileStays(), world.persistence);
    const documents: { document: LiveDocumentKey; at: string }[] = [];
    for (let k = 0; k < 3; k += 1) documents.push({ document: await world.add(`/${k}.adoc`, 'one\ntwo\nthree\n'), at: `/${k}.adoc` });
    const kept = new Map<string, { token: string; content: string }>();
    const rooms = new Map<string, Awaited<ReturnType<typeof world.open>>>();
    let stale = 0;
    let notSent = 0;
    for (let step = 0; step < 40; step += 1) {
      now += [10, 10, 400, 3000][dice(4)]!;
      const { document, at } = documents[dice(3)]!;
      const room = rooms.get(at);
      switch (dice(9)) {
        case 0: { if (!room) rooms.set(at, await world.open(document)); break; }
        case 1: { await room?.close(); rooms.delete(at); break; }
        case 2: { world.git.isAtWork = !world.git.isAtWork; if (!world.git.isAtWork) await world.persistence.writeWaiting(world.projectId.value); break; }
        case 3: case 4: case 5: { if (!room) await files.write(world.projectId, FilePath.create(at), Buffer.from(`one\n${'abc'[dice(3)]}wo\nthree\n`)); break; }
        default: { await (room ? room.type('abc'[dice(3)]!) : world.edit(document, 'abc'[dice(3)]!)); }
      }
      const asked = documents.map(({ document: one }) => ({ document: one, have: kept.get(one.yjsStateId.value)?.token ?? null }));
      for (const [id, answer] of await world.texts.read(world.projectId, asked)) {
        if (answer === null || answer === 'unreadable') throw new Error('every document can be read');
        if (answer.content === undefined) notSent += 1;
        else kept.set(id, { token: answer.token, content: answer.content });
      }
      for (const { document: one } of documents) {
        const { content } = kept.get(one.yjsStateId.value)!;
        const live = await gateway.transact(one, null, (text) => text.text());
        if (content !== live) stale += 1;
      }
    }
    for (const room of rooms.values()) await room.close();
    return { stale, notSent };
  } finally {
    await world.cleanup();
  }
}

async function sessions(fault: Fault) {
  const all = { stale: 0, notSent: 0 };
  for (let seed = 1; seed <= 12; seed += 1) {
    const { stale, notSent } = await session(seed, fault);
    all.stale += stale;
    all.notSent += notSent;
  }
  return all;
}

describe('the texts somebody keeps of documents others work on', () => {
  it('are those of the documents after every step', async () => {
    const { stale, notSent } = await sessions('none');
    expect(stale).toBe(0);
    expect(notSent).toBeGreaterThan(100);
  });

  it.each(['young stamps are trusted', 'only the size is told'] as const)('would not be when %s', async (fault) => {
    const { stale } = await sessions(fault);
    expect(stale).toBeGreaterThan(0);
  });
});
