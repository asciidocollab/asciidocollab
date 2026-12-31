import { FileNode } from '../../entities/file-node';
import { FilePath } from '../../value-objects/files/file-path';
import { FileName } from '../../value-objects/files/file-name';
import { ValidationError } from '../../errors/common/validation-error';
import { UnsupportedFileNameError } from '../../errors/file-tree/unsupported-file-name';
import { Result } from '../../types/result';

/**
 * Computes the path prefix for a child node given its parent's path.
 * The root folder ("/") is its own prefix; other folders append a trailing slash.
 */
export function buildParentPath(parentPathValue: string): string {
  return parentPathValue === '/' ? '/' : `${parentPathValue}/`;
}

/**
 * Tells whether a file or folder is where a caller may change something.
 *
 * @param node - The file or folder as it is now.
 * @param path - The path the caller was allowed, or undefined when it may be anywhere.
 * @returns False once it was moved or renamed away from that path.
 */
export function isStillAt(node: FileNode, path: FilePath | undefined): boolean {
  return path === undefined || node.path.equals(path);
}

/**
 * The path a new or renamed node gets inside a folder, once its name is known to be one a user may pick
 * ({@link FileName}). An unsupported name is an answer for the user, not a fault, so it comes back as a
 * failure instead of an exception.
 *
 * @param parentPath - The folder's path, ending in `/` (see `buildParentPath`).
 * @param name - The name the user picked.
 * @returns The node's path, or an {@link UnsupportedFileNameError} saying why the name cannot be used.
 */
export function pathForNewName(parentPath: string, name: string): Result<FilePath, UnsupportedFileNameError> {
  try {
    FileName.create(name);
    return { success: true, value: FilePath.create(`${parentPath}${name}`) };
  } catch (error) {
    if (error instanceof ValidationError) return { success: false, error: new UnsupportedFileNameError(error.message) };
    throw error;
  }
}
