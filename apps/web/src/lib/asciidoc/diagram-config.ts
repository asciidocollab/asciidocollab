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

/**
 * Reads any text file of the project, from the editor where that has it.
 *
 * @param getFiles - Gives the texts the editor has, by project path.
 * @param readStored - Reads a file from the server, and has it noticed from then on when somebody changes it.
 * @returns A function that gives the text at a path as it is at present.
 */
export function projectFileReader(getFiles: () => Readonly<Record<string, string>>, readStored: ReadProjectFile): ReadProjectFile {
  return async (path) => {
    const files = getFiles();
    const stored = readStored(path);
    if (!Object.hasOwn(files, path)) return stored;
    // Asked for only to notice a change. The text is here, so it is no matter when it cannot be loaded.
    stored.catch(() => {});
    return files[path];
  };
}

/** Reads files for an export, and remembers which of them could not be loaded. */
export interface ExportReader {
  /** Reads a file as the given reader does, if there was one. */
  readonly readFile: ReadProjectFile | undefined;
  /**
   * Tells why the export has to stop: a diagram is drawn without a configuration file that fails to load, which
   * would go unseen in the exported document.
   *
   * @returns What to tell the user, or `undefined` when every file was read or is not in the project.
   */
  readonly failure: () => string | undefined;
}

/**
 * Watches the reading of configuration files for one export.
 *
 * @param readFile - Reads a file of the project.
 * @returns The reader to hand to the drawing, and what it met.
 */
export function readForExport(readFile: ReadProjectFile | undefined): ExportReader {
  const unloaded = new Set<string>();
  return {
    readFile: readFile && (async (path) => {
      try {
        return await readFile(path);
      } catch (error) {
        unloaded.add(path);
        throw error;
      }
    }),
    failure: () => (unloaded.size === 0 ? undefined : `${[...unloaded].join(', ')} could not be loaded. Nothing was exported; try again.`),
  };
}
