import type { FileTreeNode } from './types';

/** A number with its noun, such as "1,248 files". */
function counted(count: number, noun: string): string {
  return `${count.toLocaleString('en')} ${count === 1 ? noun : `${noun}s`}`;
}

/** Counts the files and folders below these nodes, themselves included. */
function countNodes(nodes: readonly FileTreeNode[]): { files: number; folders: number } {
  const totals = { files: 0, folders: 0 };
  for (const node of nodes) {
    if (node.type === 'file') {
      totals.files += 1;
      continue;
    }
    const inside = countNodes(node.children);
    totals.files += inside.files;
    totals.folders += inside.folders + 1;
  }
  return totals;
}

/**
 * Says what is lost when a file or folder is deleted.
 *
 * @param contents - What the folder holds now; nothing for a file.
 * @returns One sentence, with the number of files and folders that go with the folder.
 */
export function deletionRisk(contents: readonly FileTreeNode[]): string {
  const { files, folders } = countNodes(contents);
  if (files === 0 && folders === 0) return 'It is deleted for everyone in this project.';
  const lost = [files > 0 && counted(files, 'file'), folders > 0 && counted(folders, 'folder')].filter(Boolean);
  return `This also deletes ${lost.join(' and ')}, for everyone in this project.`;
}
