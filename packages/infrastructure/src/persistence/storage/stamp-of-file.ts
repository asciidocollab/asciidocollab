import { stat } from 'node:fs/promises';
import type { FileStamp } from '@asciidocollab/domain';

const inMs = (nanoseconds: bigint): number => Number(nanoseconds / 1_000_000n);

/**
 * Asks the file system which bytes a file holds. An inode is used again after its file is gone, and some writes keep
 * it, so it is the time of the last change that tells two contents apart.
 *
 * @param absPath - Where the file is.
 * @returns Its stamp.
 * @throws {Error} When there is no such file, or it can not be looked at.
 */
export async function stampOfFile(absPath: string): Promise<FileStamp> {
  const { ino, size, mtimeNs, ctimeNs } = await stat(absPath, { bigint: true });
  return { value: `${ino}.${size}.${mtimeNs}.${ctimeNs}`, changedAt: Math.max(inMs(mtimeNs), inMs(ctimeNs)), size: Number(size) };
}
