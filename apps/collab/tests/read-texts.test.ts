import { randomUUID } from 'node:crypto';
import { FilePath, ProjectId, YjsStateId } from '@asciidocollab/domain';
import type { LiveDocumentKey } from '@asciidocollab/domain';
import { answerReadTexts, parseReadTextsBody, type TextNow } from '../src/read-texts';
import { roomNameOf } from '../src/yjs-live-document-gateway';
import { stateOfEarlierServer } from './helpers/state-of-earlier-server';
import { textWorld } from './helpers/text-world';

type World = Awaited<ReturnType<typeof textWorld>>;

let world: World;
beforeEach(async () => {
  world = await textWorld();
});
afterEach(async () => {
  jest.restoreAllMocks();
  await world.cleanup();
});

/** An answer that names a text. */
function text(answer: TextNow | undefined): { token: string; content?: string } {
  if (answer === undefined || answer === null || answer === 'unreadable') throw new Error(`no text: ${String(answer)}`);
  return answer;
}

const write = (at: string, content: string) => world.files.write(world.projectId, FilePath.create(at), Buffer.from(content, 'utf8'));

const askAll = (documents: readonly LiveDocumentKey[]) => world.texts.read(world.projectId, documents.map((document) => ({ document, have: null })));

/** The same as the room holds once somebody opens it, which the reader does not do. */
async function isWhatALoadGives(document: LiveDocumentKey) {
  const loads = jest.spyOn(world.persistence, 'onLoadDocument');
  const saves = jest.spyOn(world.states, 'save');
  const writes = jest.spyOn(world.files, 'write');
  const read = text(await world.ask(document)).content;
  for (const call of [loads, saves, writes]) expect(call).not.toHaveBeenCalled();
  expect(world.server.hocuspocus.documents.has(roomNameOf(document))).toBe(false);
  const room = await world.open(document);
  expect(read).toBe(await room.text());
  await room.close();
  return read;
}

describe('the text of a room that is open', () => {
  it('is sent once, and again only after a change', async () => {
    const document = await world.add('/a.adoc', 'one\r\ntwo\r\n');
    const room = await world.open(document);
    const first = text(await world.ask(document));
    expect(first.content).toBe('one\ntwo\n');
    expect(await world.ask(document, first.token)).toEqual({ token: first.token });
    await room.type('x');
    const second = text(await world.ask(document, first.token));
    expect(second).toEqual({ token: expect.not.stringMatching(first.token), content: 'xone\ntwo\n' });
    await room.close();
  });

  it('never has the token of an earlier load, although it counts from the start again', async () => {
    const document = await world.add('/a.adoc', 'one\n');
    const tokens = new Set<string>();
    for (let load = 0; load < 3; load += 1) {
      const room = await world.open(document);
      tokens.add(text(await world.ask(document)).token);
      await room.close();
      await world.server.hocuspocus.unloadDocument(world.server.hocuspocus.documents.get(roomNameOf(document))!).catch(() => undefined);
    }
    expect(tokens.size).toBe(3);
  });
});

describe('the text of a room that is not open', () => {
  it('is that of its file while it was never opened', async () => {
    const document = await world.add('/a.adoc', 'one\r\ntwo\r\n');
    expect(await isWhatALoadGives(document)).toBe('one\ntwo\n');
  });

  it.each(['on its own', 'after its file was saved some other way'])('has no byte order mark when an earlier server saved one with it, %s', async (how) => {
    const document = await world.add('/a.adoc', '\uFEFFone\ntwo\n');
    await world.states.save(document.projectId, document.yjsStateId, stateOfEarlierServer('\uFEFFone\ntwo\n'));
    if (how !== 'on its own') await write('/a.adoc', '\uFEFFone\nTWO\n');
    expect(await isWhatALoadGives(document)).toBe(how === 'on its own' ? 'one\ntwo\n' : 'one\nTWO\n');
  });

  it('is that of its saved state after somebody typed', async () => {
    const document = await world.add('/a.adoc', 'one\r\ntwo\r\n');
    await world.edit(document, 'typed ');
    expect(await isWhatALoadGives(document)).toBe('typed one\ntwo\n');
  });

  it('can not be read while a recorded document has neither a state nor a file, and is not taken for empty', async () => {
    const document = await world.add('/a.adoc', 'one\n');
    await world.files.remove(world.projectId, FilePath.create('/a.adoc'));
    expect(await world.ask(document)).toBe('unreadable');
    await write('/a.adoc', '');
    expect(text(await world.ask(document)).content).toBe('');
  });

  it('takes in a file that was saved some other way since', async () => {
    const document = await world.add('/a.adoc', 'one\ntwo\n');
    await world.edit(document, 'typed ');
    await write('/a.adoc', 'typed one\r\nTWO\r\n');
    expect(await isWhatALoadGives(document)).toBe('typed one\nTWO\n');
  });

  it('keeps the lines of both when what both started from is lost', async () => {
    const document = await world.add('/a.adoc', 'one\n');
    world.git.isAtWork = true;
    await world.edit(document, 'typed\n');
    await world.persistence.onDestroy();
    // The process that knew that the file waits for git is gone.
    const later = world.makeTexts();
    jest.spyOn(world.persistence, 'isHeld').mockReturnValue(false);
    Reflect.get(world.persistence, 'held').clear();
    world.git.isAtWork = false;
    await write('/a.adoc', 'other\n');
    const read = text(await world.ask(document, null, later)).content;
    expect(read).toContain('typed\n');
    expect(read).toContain('other\n');
    expect(await isWhatALoadGives(document)).toBe(read);
  });

  it('is the saved state while git holds the files, and another one afterwards', async () => {
    const document = await world.add('/a.adoc', 'one\n');
    await world.edit(document, 'typed ');
    world.git.isAtWork = true;
    await write('/a.adoc', 'from git\n');
    const during = text(await world.ask(document));
    expect(during.content).toBe('typed one\n');
    world.git.isAtWork = false;
    expect(text(await world.ask(document, during.token))).toEqual({ token: expect.any(String), content: 'from git\n' });
    expect(await isWhatALoadGives(document)).toBe('from git\n');
  });

  it('is the saved state while its file waits', async () => {
    const document = await world.add('/a.adoc', 'one\n');
    world.git.isAtWork = true;
    await world.edit(document, 'typed ');
    expect(world.persistence.isHeld(roomNameOf(document))).toBe(true);
    expect(text(await world.ask(document)).content).toBe('typed one\n');
    world.git.isAtWork = false;
    jest.spyOn(world.persistence, 'gitIsAtWorkIn').mockResolvedValue(false);
    await world.persistence.writeWaiting(world.projectId.value);
    await write('/a.adoc', 'later one\n');
    // The room does not know yet that its file was written meanwhile; a load learns it, and so does a read.
    expect(await isWhatALoadGives(document)).toBe('later one\n');
  });

  it('is sent once, and again only when its state or its file is another', async () => {
    const document = await world.add('/a.adoc', 'one\n');
    const first = text(await world.ask(document));
    const load = jest.spyOn(world.files, 'read');
    expect(await world.ask(document, first.token)).toEqual({ token: first.token });
    expect(load).not.toHaveBeenCalled();
    await write('/a.adoc', 'two\n');
    const second = text(await world.ask(document, first.token));
    expect(second.content).toBe('two\n');
    await world.edit(document, 'x');
    const third = text(await world.ask(document, second.token));
    expect(third.content).toBe('xtwo\n');
    expect(new Set([first.token, second.token, third.token]).size).toBe(3);
  });

  it('is sent each time while its files are younger than two seconds', async () => {
    world.clock.ahead = 0;
    const document = await world.add('/a.adoc', 'one\n');
    const first = text(await world.ask(document));
    const second = text(await world.ask(document, first.token));
    expect(second.content).toBe('one\n');
    expect(second.token).not.toBe(first.token);
    world.clock.ahead = 2100;
    const third = text(await world.ask(document, second.token));
    expect(third.content).toBe('one\n');
    expect(await world.ask(document, third.token)).toEqual({ token: third.token });
  });

  it('is asked for once more when it changed while it was read', async () => {
    const document = await world.add('/a.adoc', 'one\n');
    const settled = text(await world.ask(document)).token;
    const { read } = world.files;
    jest.spyOn(world.files, 'read').mockImplementationOnce(async (...where) => {
      const bytes = await read.apply(world.files, where);
      await write('/a.adoc', 'two\n');
      return bytes;
    });
    const torn = text(await world.ask(document));
    expect(torn.content).toBe('one\n');
    expect(torn.token).not.toBe(settled);
    expect(text(await world.ask(document, torn.token)).content).toBe('two\n');
  });

  it('is not taken from another file that came to its path while it was read', async () => {
    const document = await world.add('/a.adoc', 'mine\n');
    const other = await world.add('/b.adoc', 'other\n');
    const { read } = world.files;
    jest.spyOn(world.files, 'read').mockImplementationOnce(async () => {
      world.point(document, '/c.adoc');
      world.point(other, '/a.adoc');
      await write('/c.adoc', 'mine\n');
      await write('/a.adoc', 'other\n');
      return read.call(world.files, world.projectId, FilePath.create('/a.adoc'));
    });
    expect(await world.ask(document)).toBeUndefined();
    expect(text(await world.ask(document)).content).toBe('mine\n');
  });

  it('is asked for once more when git began while it was read', async () => {
    const document = await world.add('/a.adoc', 'one\n');
    await world.edit(document, 'typed ');
    await write('/a.adoc', 'half of what git writes\n');
    jest.spyOn(world.states, 'load').mockImplementationOnce(async () => {
      world.git.isAtWork = true;
      return null;
    });
    expect(await world.ask(document)).toBeUndefined();
    expect(text(await world.ask(document)).content).toBe('typed one\n');
  });

  it('waits for a rename when nothing is at the path yet', async () => {
    const document = await world.add('/a.adoc', 'one\n');
    const { read } = world.files;
    jest.spyOn(world.files, 'read').mockResolvedValueOnce(null).mockImplementation((...where) => read.apply(world.files, where));
    expect(text(await world.ask(document)).content).toBe('one\n');
  });

  it('has another token in another process, which knows less of its files', async () => {
    const document = await world.add('/a.adoc', 'one\n');
    const { token } = text(await world.ask(document));
    expect(text(await world.ask(document, token, world.makeTexts())).content).toBe('one\n');
  });
});

describe('many texts', () => {
  it('says of a document that is gone, or in another project, that there is none', async () => {
    const [kept, gone] = [await world.add('/a.adoc', 'one\n'), await world.add('/b.adoc', 'two\n')];
    world.forget(gone);
    const answers = await askAll([gone, kept]);
    expect(answers.get(gone.yjsStateId.value)).toBeNull();
    expect(text(answers.get(kept.yjsStateId.value)).content).toBe('one\n');
    const elsewhere = ProjectId.create(randomUUID());
    const there = await world.texts.read(elsewhere, [{ document: { projectId: elsewhere, yjsStateId: kept.yjsStateId }, have: null }]);
    expect(there.get(kept.yjsStateId.value)).toBeNull();
  });

  it('lets one that can not be read stand alone, and reports it', async () => {
    const [good, broken, blocked] = [await world.add('/a.adoc', 'one\n'), await world.add('/b.adoc', 'two\n'), await world.add('/c.adoc', 'three\n')];
    await world.states.save(world.projectId, broken.yjsStateId, Buffer.from([1, 1, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255]));
    const { stamp } = world.files;
    jest.spyOn(world.files, 'stamp').mockImplementation(async (projectId, at) => {
      if (at.value === '/c.adoc') throw new Error('disk');
      return stamp.call(world.files, projectId, at);
    });
    const answers = await askAll([broken, blocked, good]);
    expect(answers.get(broken.yjsStateId.value)).toBe('unreadable');
    expect(answers.get(blocked.yjsStateId.value)).toBe('unreadable');
    expect(text(answers.get(good.yjsStateId.value)).content).toBe('one\n');
    expect(world.logger.error).toHaveBeenCalledTimes(2);
  });

  it('are sent without those whose files a rename holds, after one short wait for all of these', async () => {
    const good = await world.add('/a.adoc', 'one\n');
    const held: LiveDocumentKey[] = [];
    for (let k = 0; k < 60; k += 1) {
      const document = await world.add(`/old/${k}.adoc`, 'x');
      world.point(document, `/new/${k}.adoc`);
      held.push(document);
    }
    world.moving.isGoing = true;
    const answers = await askAll([held[0]!, good, ...held.slice(1)]);
    expect([...answers.keys()]).toEqual([good.yjsStateId.value]);
    expect(world.logger.error).not.toHaveBeenCalled();
    expect(world.moving.waits.reduce<number>((all, wait) => all + (wait ?? 10_000), 0)).toBeLessThanOrEqual(1000);

    // Also when there is no other.
    expect(await askAll(held)).toMatchObject({ size: 0 });
    world.moving.isGoing = false;
    expect(await askAll(held)).toMatchObject({ size: 60 });
  });

  it('do not wait again for one whose file can not be had for another reason', async () => {
    const document = await world.add('/a.adoc', 'one\n');
    world.point(document, '/b.adoc');
    world.moving.isGoing = true;
    world.moving.error = new Error('the database is gone');
    expect(await world.ask(document)).toBe('unreadable');
    expect(world.logger.error).toHaveBeenCalledTimes(1);
  });

  it('are all looked at, however many there are', async () => {
    const documents: LiveDocumentKey[] = [];
    for (let k = 0; k < 120; k += 1) documents.push(await world.add(`/${k}.adoc`, `${k}`));
    const answers = await askAll(documents);
    expect(documents.map(({ yjsStateId }) => text(answers.get(yjsStateId.value)).content)).toEqual(documents.map((_, k) => String(k)));
  });

  it('come in several answers when they are long, open rooms and closed ones', async () => {
    const long = 'x'.repeat(1_500_000);
    const documents = [];
    for (let k = 0; k < 6; k += 1) documents.push(await world.add(`/${k}.adoc`, `${k}${long}`));
    const rooms = [await world.open(documents[0]!), await world.open(documents[1]!), await world.open(documents[2]!)];
    let left = documents;
    const sizes: number[] = [];
    while (left.length > 0) {
      const answers = await askAll(left);
      for (const [id, answer] of answers) expect(text(answer).content![0]).toBe(String(documents.findIndex(({ yjsStateId }) => yjsStateId.value === id)));
      sizes.push(answers.size);
      left = left.filter(({ yjsStateId }) => !answers.has(yjsStateId.value));
    }
    expect(sizes).toEqual([2, 2, 2]);
    for (const room of rooms) await room.close();
  });

  it('come in several answers when they take long, and at least one each time', async () => {
    const documents = [];
    for (let k = 0; k < 3; k += 1) documents.push(await world.add(`/${k}.adoc`, `${k}`));
    const { load } = world.states;
    jest.spyOn(world.states, 'load').mockImplementation((...which) => {
      world.clock.ahead += 1600;
      return load.apply(world.states, which);
    });
    expect(await askAll(documents)).toMatchObject({ size: 1 });
    expect(await askAll(documents.slice(1))).toMatchObject({ size: 1 });
  });

  it('let others run between two of them', async () => {
    const documents = [];
    for (let k = 0; k < 5; k += 1) documents.push(await world.add(`/${k}.adoc`, `${k}`));
    const rooms = [];
    for (const document of documents) rooms.push(await world.open(document));
    let turns = 0;
    let isDone = false;
    const turn = () => { turns += 1; if (!isDone) setImmediate(turn); };
    setImmediate(turn);
    await askAll(documents);
    isDone = true;
    expect(turns).toBeGreaterThanOrEqual(5);
    for (const room of rooms) await room.close();
  });
});

describe('a request for texts', () => {
  const projectId = '770e8400-e29b-41d4-a716-446655440003';
  const yjsStateId = '11111111-e29b-41d4-a716-446655440111';
  const body = (files: unknown, project: unknown = projectId) => JSON.stringify({ projectId: project, files });

  it.each([
    ['no JSON', '{'],
    ['no project', body([{ yjsStateId, have: null }], 7)],
    ['a project that is no id', body([{ yjsStateId, have: null }], 'x/../y')],
    ['no list', body({ yjsStateId, have: null })],
    ['no files', body([])],
    ['a file that is no object', body([yjsStateId])],
    ['a document that is no id', body([{ yjsStateId: '../secret', have: null }])],
    ['nothing said of what is there', body([{ yjsStateId }])],
    ['a token that is no text', body([{ yjsStateId, have: 1 }])],
  ])('is refused with %s', async (_, raw) => {
    expect(parseReadTextsBody(raw)).toBeNull();
    const read = jest.fn();
    expect(await answerReadTexts(raw, { texts: { read } })).toEqual({ status: 400, body: { error: 'Invalid body' } });
    expect(read).not.toHaveBeenCalled();
  });

  it('is answered with what there is of each document', async () => {
    const read = jest.fn(async () => new Map<string, TextNow>([[yjsStateId, { token: 't', content: 'c' }], ['b', null], ['c', 'unreadable'], ['d', { token: 'u' }]]));
    const answer = await answerReadTexts(body([{ yjsStateId, have: 's' }]), { texts: { read } });
    expect(answer).toEqual({ status: 200, body: { texts: { [yjsStateId]: { token: 't', content: 'c' }, b: null, c: 'unreadable', d: { token: 'u' } } } });
    const key = { projectId: ProjectId.create(projectId), yjsStateId: YjsStateId.create(yjsStateId) };
    expect(read).toHaveBeenCalledWith(key.projectId, [{ document: key, have: 's' }]);
  });
});
