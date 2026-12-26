import type { ReviewItemDto, SuggestionDto } from '@asciidocollab/shared';
import { filesWithReviewItems, neighbourFile } from '@/lib/review/files-with-review-items';
import { suggestionDto } from '../../helpers/suggestions';

const fetchMock = jest.fn();

function item(id: string, fileNodeId?: string): ReviewItemDto {
  return {
    id, projectId: 'p1', documentId: `d-${id}`, fileNodeId, kind: 'task', author: null, body: 'Hello', reactions: [],
    createdAt: '2026-12-20T12:00:00.000Z', updatedAt: '2026-12-20T12:00:00.000Z',
  };
}

function serve(items: ReviewItemDto[], pages: SuggestionDto[][]) {
  let page = 0;
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes('/review-items')) return { ok: true, status: 200, json: async () => ({ data: { items } }) };
    const entries = (pages[page] ?? []).map((suggestion) => ({ kind: 'suggestion', suggestion }));
    page += 1;
    return { ok: true, status: 200, json: async () => ({ entries, total: 9, nextCursor: page < pages.length ? `c${page}` : null }) };
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
});

describe('filesWithReviewItems', () => {
  it('names each file with a comment, a task or a suggestion once, over all pages', async () => {
    serve([item('i1', 'f1'), item('i2', 'f2'), item('i3')], [[suggestionDto({ fileId: 'f1' })], [suggestionDto({ id: 's2', fileId: 'f3' })]]);
    const files = await filesWithReviewItems('p1');
    expect(files.toSorted()).toEqual(['f1', 'f2', 'f3']);
  });

  it('leaves out what has no place in a text: whole files and deleted ones', async () => {
    serve([], [[suggestionDto({ op: 'REPLACE_BINARY', fileId: 'f1' }), suggestionDto({ id: 's2', fileId: null })]]);
    expect(await filesWithReviewItems('p1')).toEqual([]);
  });

  it('fails when either list cannot be read', async () => {
    serve([item('i1', 'f1')], [[]]);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    await expect(filesWithReviewItems('p1')).rejects.toThrow();
  });
});

describe('neighbourFile', () => {
  const files = [{ path: 'c.adoc' }, { path: 'a.adoc' }, { path: 'b.adoc' }];

  it.each([
    ['b.adoc', 1, 'c.adoc'],
    ['b.adoc', -1, 'a.adoc'],
    ['c.adoc', 1, 'a.adoc'],
    ['a.adoc', -1, 'c.adoc'],
    ['bb.adoc', 1, 'c.adoc'],
    ['bb.adoc', -1, 'b.adoc'],
  ])('from %s by %i goes to %s', (from, delta, path) => {
    expect(neighbourFile(files, from, delta)).toEqual({ path });
  });

  it.each([1, -1])('has no answer without another file, by %i', (delta) => {
    expect(neighbourFile([{ path: 'a.adoc' }], 'a.adoc', delta)).toBeNull();
  });
});
