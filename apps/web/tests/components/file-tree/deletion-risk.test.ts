import { deletionRisk } from '@/components/file-tree/deletion-risk';
import type { FileTreeNode } from '@/components/file-tree/types';

const file = (id: string): FileTreeNode => ({ id, name: id, type: 'file', path: `/${id}`, parentId: 'root', children: [] });
const folder = (id: string, ...children: FileTreeNode[]): FileTreeNode => ({ ...file(id), type: 'folder', children });
const files = (count: number, prefix = 'f') => Array.from({ length: count }, (_, index) => file(`${prefix}${index}`));

describe('what deleting a file or folder takes with it', () => {
  test.each<[string, FileTreeNode[], string]>([
    ['nothing more for a file or an empty folder', [], 'It is deleted for everyone in this project.'],
    ['one file', files(1), 'This also deletes 1 file, for everyone in this project.'],
    ['files without a folder', files(3), 'This also deletes 3 files, for everyone in this project.'],
    ['only folders', [folder('a', folder('b'))], 'This also deletes 2 folders, for everyone in this project.'],
    ['one file in one folder', [folder('a', file('b'))], 'This also deletes 1 file and 1 folder, for everyone in this project.'],
    [
      'many, at every depth',
      [folder('a', folder('b', ...files(1200))), folder('c', ...files(40, 'g')), ...files(8, 'h')],
      'This also deletes 1,248 files and 3 folders, for everyone in this project.',
    ],
  ])('%s', (_what, contents, sentence) => {
    expect(deletionRisk(contents)).toBe(sentence);
  });
});
