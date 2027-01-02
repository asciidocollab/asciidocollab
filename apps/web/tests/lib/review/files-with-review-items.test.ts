import type { ReviewItemDto, SuggestionDto } from '@asciidocollab/shared';
import type { FileTreeNode } from '@/components/file-tree/types';
import { neighbourFile, nextFileToReview } from '@/lib/review/files-with-review-items';
import { FIRST_REVIEW_FILTER, type ReviewFilter } from '@/lib/review/review-filter';
import { suggestionDto } from '../../helpers/suggestions';

const fetchMock = jest.fn();

function next(fileId: string, delta: number, filter: Partial<ReviewFilter> = {}, decidedIds: ReadonlySet<string> = new Set()) {
  return nextFileToReview({ projectId: 'p1', fileId, delta, filter: { ...FIRST_REVIEW_FILTER, ...filter }, userId: 'me', decidedIds });
}

function item(id: string, fileNodeId?: string, changes: Partial<ReviewItemDto> = {}): ReviewItemDto {
  return {
    id, projectId: 'p1', documentId: `d-${id}`, fileNodeId, kind: 'task', author: null, body: 'Hello', reactions: [],
    createdAt: '2026-12-20T12:00:00.000Z', updatedAt: '2026-12-20T12:00:00.000Z', ...changes,
  };
}

function file(id: string, path: string): FileTreeNode {
  return { id, name: path.split('/').at(-1) ?? path, type: 'file', path, parentId: 'root', children: [] };
}

const TREE: FileTreeNode = {
  id: 'root', name: '', type: 'folder', path: '/', parentId: null,
  children: [file('f1', '/a.adoc'), file('f2', '/b.adoc'), file('f3', '/c.adoc'), { ...file('part', '/part'), type: 'folder', children: [file('f4', '/part/d.adoc')] }],
};

function serve(items: ReviewItemDto[], pages: SuggestionDto[][]) {
  let page = 0;
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith('/files')) return { ok: true, status: 200, json: async () => TREE };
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

describe('nextFileToReview', () => {
  it('finds files with a comment, a task or a suggestion, over all pages', async () => {
    serve([item('i1', 'f1'), item('i2', 'f2'), item('i3')], [[suggestionDto({ fileId: 'f1' })], [suggestionDto({ id: 's2', fileId: 'f4' })]]);
    expect(await next('f1', 1)).toEqual({ id: 'f2', name: 'b.adoc', path: '/b.adoc' });
    serve([item('i1', 'f1'), item('i2', 'f2'), item('i3')], [[suggestionDto({ fileId: 'f1' })], [suggestionDto({ id: 's2', fileId: 'f4' })]]);
    expect(await next('f1', -1)).toEqual({ id: 'f4', name: 'd.adoc', path: '/part/d.adoc' });
  });

  it('leaves out what has no place in a text: whole files and deleted ones', async () => {
    serve([item('i1', 'gone')], [[suggestionDto({ op: 'REPLACE_BINARY', fileId: 'f2' }), suggestionDto({ id: 's2', fileId: null })]]);
    expect(await next('f1', 1)).toBeNull();
  });

  it('passes over a file whose suggestions are all being decided, not one with another left', async () => {
    const pages = [[suggestionDto({ fileId: 'f2' }), suggestionDto({ id: 's2', fileId: 'f3' }), suggestionDto({ id: 's3', fileId: 'f3' })]];
    serve([], pages);
    expect(await next('f1', 1, {}, new Set(['s1', 's2']))).toMatchObject({ id: 'f3' });
    serve([], pages);
    expect(await next('f1', 1, {}, new Set(['s1', 's2', 's3']))).toBeNull();
  });

  it('goes on from the start when the open file is no longer in the project', async () => {
    serve([item('i2', 'f2'), item('i4', 'f4')], [[]]);
    expect(await next('gone', 1)).toEqual({ id: 'f2', name: 'b.adoc', path: '/b.adoc' });
  });

  const me = { id: 'me', displayName: 'Me', avatarKey: null };
  it.each([
    ['everything', false, 'f2'],
    ['tasks', false, 'f2'],
    ['tasks', true, 'f2'],
    ['mine', false, 'f3'],
    ['mine', true, 'f2'],
    ['suggestions', false, 'f4'],
  ] as const)('stops for %s, resolved ones %s, first at %s', async (show, includeResolved, id) => {
    const resolvedAt = '2026-12-21T12:00:00.000Z';
    serve([item('i1', 'f2'), item('i2', 'f2', { assignee: me, resolvedAt }), item('i3', 'f3', { assignee: me })], [[suggestionDto({ fileId: 'f4' })]]);
    expect(await next('f1', 1, { show, includeResolved })).toMatchObject({ id });
  });

  it('does not take a reply for a comment', async () => {
    serve([item('i1', 'f2', { kind: 'comment', parentId: 'gone' }), item('i2', 'f3', { kind: 'comment' })], [[]]);
    expect(await next('f1', 1, { show: 'comments' })).toMatchObject({ id: 'f3' });
  });

  it('asks only for the lists the filter needs', async () => {
    const asked = () => fetchMock.mock.calls.map(([url]) => String(url)).join(' ');
    serve([], [[]]);
    await next('f1', 1, { show: 'suggestions' });
    expect(asked()).not.toContain('/review-items');
    fetchMock.mockClear();
    await next('f1', 1, { show: 'mine' });
    expect(asked()).not.toContain('/review-queue');
  });

  it.each(['/files', '/review-items', '/review-queue'])('fails when %s cannot be read', async (part) => {
    serve([item('i2', 'f2')], [[]]);
    const answer = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (url: string) => (url.includes(part) ? { ok: false, status: 500, json: async () => ({}) } : answer?.(url)));
    await expect(next('f1', 1)).rejects.toThrow();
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
