import {
  CollaborativeDocumentUnavailableError, ContentId, Document, DocumentId, MAX_EDITABLE_TEXT_BYTES, MimeType, ProjectTexts, YjsStateId,
} from '../../../src';
import type { CurrentText, FileNode } from '../../../src';
import { InMemoryDocumentRepository } from '../../ports/file-tree/in-memory-document.repository';
import { InMemoryProjectFileStore } from '../../ports/storage/in-memory-project-file-store';
import { InMemoryClock } from '../../ports/time/in-memory-clock';
import { fileOf, PROJECT } from '../agent/outline-world';

const STATE = YjsStateId.create('550e8400-e29b-41d4-a716-446655440201');

async function world() {
  const documents = new InMemoryDocumentRepository();
  const fileStore = new InMemoryProjectFileStore();
  const clock = new InMemoryClock();
  const asked: [string, string | null][][] = [];
  const live = new Map<string, CurrentText>([[STATE.value, { kind: 'text', token: 't1', content: 'live' }]]);
  const state = { isDown: false };
  const texts = new ProjectTexts({
    documents, fileStore, clock,
    liveTexts: {
      readTexts: async (_, wanted) => {
        asked.push([...wanted]);
        return state.isDown ? { success: false, error: new CollaborativeDocumentUnavailableError() } : { success: true, value: live };
      },
    },
  });
  const edited = fileOf(1, 'edited.adoc');
  const stored = fileOf(2, 'stored.adoc');
  await documents.save(new Document(DocumentId.create('550e8400-e29b-41d4-a716-446655440301'), edited.id, ContentId.create('550e8400-e29b-41d4-a716-446655440401'), STATE, MimeType.create('text/asciidoc')));
  await fileStore.write(PROJECT, stored.path, Buffer.from('\uFEFFa\r\nb'));
  const read = async (file: FileNode, have: string | null = null) => {
    const answer = await texts.read(PROJECT, [{ file, have }]);
    return answer.success ? answer.value.get(file.id.value) : answer.error.name;
  };
  return { fileStore, clock, asked, live, state, texts, edited, stored, read };
}

describe('the texts of a project', () => {
  it('come from the live documents with one question, and from the store where there is none', async () => {
    const { texts, edited, stored, asked } = await world();
    const answer = await texts.read(PROJECT, [{ file: edited, have: 'old' }, { file: stored, have: null }]);
    expect(answer).toMatchObject({ success: true });
    if (!answer.success) throw answer.error;
    expect(answer.value.get(edited.id.value)).toEqual({ kind: 'text', token: 't1', content: 'live' });
    expect(answer.value.get(stored.id.value)).toMatchObject({ kind: 'text', content: 'a\nb' });
    expect(asked).toEqual([[[STATE.value, 'old']]]);
  });

  it('ask nobody when nothing is wanted or no live document is among them', async () => {
    const { texts, stored, asked, read } = await world();
    expect(await texts.read(PROJECT, [])).toEqual({ success: true, value: new Map() });
    await read(stored);
    expect(asked).toEqual([]);
  });

  it('are never older ones when the live documents can not be reached', async () => {
    const { fileStore, state, edited, read } = await world();
    await fileStore.write(PROJECT, edited.path, Buffer.from('saved a while ago'));
    state.isDown = true;
    expect(await read(edited)).toBe('CollaborativeDocumentUnavailableError');
  });

  it('are none for a document the live side does not know', async () => {
    const { live, edited, read } = await world();
    live.clear();
    expect(await read(edited)).toEqual({ kind: 'none' });
  });

  it('are not sent again while the stored file is the same', async () => {
    const { fileStore, stored, read } = await world();
    const first = await read(stored);
    if (typeof first !== 'object' || first.kind !== 'text') throw new Error('no text');
    expect(await read(stored, first.token)).toEqual({ kind: 'known' });
    await fileStore.write(PROJECT, stored.path, Buffer.from('a\nc'));
    expect(await read(stored, first.token)).toMatchObject({ kind: 'text', content: 'a\nc' });
  });

  it('are sent again as long as the file has changed only just now', async () => {
    const { fileStore, clock, stored, read } = await world();
    const changedAt = clock.now().getTime();
    jest.spyOn(fileStore, 'stamp').mockResolvedValue({ value: 's', changedAt, size: 4 });
    const first = await read(stored);
    if (typeof first !== 'object' || first.kind !== 'text') throw new Error('no text');
    expect(await read(stored, first.token)).toMatchObject({ kind: 'text' });
    clock.set(new Date(changedAt + 2000));
    const settled = await read(stored);
    if (typeof settled !== 'object' || settled.kind !== 'text') throw new Error('no text');
    expect(await read(stored, settled.token)).toEqual({ kind: 'known' });
  });

  it('are none for a file that is not there, and unreadable for one that is no text', async () => {
    const { fileStore, stored, read } = await world();
    expect(await read(fileOf(3, 'gone.adoc'))).toEqual({ kind: 'none' });
    await fileStore.write(PROJECT, stored.path, Buffer.from([0, 1, 2]));
    expect(await read(stored)).toMatchObject({ kind: 'unreadable' });
  });

  it('are not looked for in a file whose name or size says that it is no text', async () => {
    const { fileStore, read } = await world();
    const [film, long, gone] = [fileOf(3, 'film.mp4'), fileOf(4, 'long.txt'), fileOf(5, 'gone.mp4')];
    await fileStore.write(PROJECT, film.path, Buffer.from('text all the same'));
    await fileStore.write(PROJECT, long.path, Buffer.alloc(MAX_EDITABLE_TEXT_BYTES + 1, 'a'));
    const reads = jest.spyOn(fileStore, 'read');
    expect([await read(film), await read(long), await read(gone)]).toMatchObject([{ kind: 'unreadable' }, { kind: 'unreadable' }, { kind: 'none' }]);
    expect(reads).not.toHaveBeenCalled();
    await fileStore.write(PROJECT, long.path, Buffer.alloc(MAX_EDITABLE_TEXT_BYTES, 'a'));
    expect(await read(long)).toMatchObject({ kind: 'text' });
  });

  it('are looked for once in a file that turns out to hold none, until it is another', async () => {
    const { fileStore, stored, read } = await world();
    await fileStore.write(PROJECT, stored.path, Buffer.from([0, 1, 2]));
    const reads = jest.spyOn(fileStore, 'read');
    const first = await read(stored);
    if (typeof first !== 'object' || first.kind !== 'unreadable') throw new Error('it was read');
    expect(await read(stored, first.token)).toEqual({ kind: 'known' });
    expect(reads).toHaveBeenCalledTimes(1);
    await fileStore.write(PROJECT, stored.path, Buffer.from('text'));
    expect(await read(stored, first.token)).toMatchObject({ kind: 'text', content: 'text' });
  });

  it('have another token when the same bytes are at another path', async () => {
    const { fileStore, stored, read } = await world();
    jest.spyOn(fileStore, 'stamp').mockResolvedValue({ value: 's', changedAt: 0, size: 4 });
    const moved = fileOf(2, 'sub/stored.adoc');
    await fileStore.write(PROJECT, moved.path, Buffer.from('a'));
    const [one, other] = [await read(stored), await read(moved)];
    expect(one).toMatchObject({ kind: 'text', token: expect.any(String) });
    expect(other).not.toMatchObject({ token: typeof one === 'object' && one.kind === 'text' ? one.token : '' });
  });
});
