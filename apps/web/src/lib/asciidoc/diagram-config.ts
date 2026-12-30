import { resolveSandboxedPath } from '@/lib/asciidoc/sandbox-path';

/**
 * Reads a text file of the project by its path. It gives `undefined` when the project has no such file, and
 * fails when the file is there and cannot be loaded.
 */
export type ReadProjectFile = (path: string) => Promise<string | undefined>;

/**
 * Reads the configuration file that a diagram asks for. Its path starts at the root of the project, as the
 * path of a picture does.
 *
 * @param path - The path as the document writes it.
 * @param readFile - Reads a file of the project.
 * @returns The text of the file, or `undefined` when the path leads to no file of the project.
 */
export async function readDiagramConfig(path: string, readFile: ReadProjectFile): Promise<string | undefined> {
  const target = resolveSandboxedPath('', path);
  return target.ok ? readFile(target.path) : undefined;
}
