import { FilePath, type FileNodeId, type FileNodeRepository } from '@asciidocollab/domain';

/**
 * A file tree in which every file is at one path, and nobody moves it.
 *
 * @param at - Where it is; null when it is gone.
 * @returns What holds a file in its place.
 */
export function fileStays(at: string | null = '/guide.adoc'): Pick<FileNodeRepository, 'whileInPlace'> {
  return {
    whileInPlace: async <T>(_id: FileNodeId, work: (path: FilePath) => Promise<T>) => (at === null ? null : { value: await work(FilePath.create(at)) }),
  };
}
