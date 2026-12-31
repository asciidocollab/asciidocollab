import type { Diagnostic } from '@asciidocollab/shared';
import { diagnosticsInSteps } from '@/lib/codemirror/asciidoc-diagnostics';
import { projectSymbolIndexInSteps, type IndexedProject, type ProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import type { ReadingStore } from '@/lib/codemirror/reading-store';
import { inOneGo } from '@/lib/steps';

/**
 * Builds the index of a project without a pause.
 *
 * @param project - What `projectSymbolIndexInSteps` takes.
 * @returns All that the project defines.
 */
export const buildProjectSymbolIndex = (...project: Parameters<typeof projectSymbolIndexInSteps>): ProjectSymbolIndex => inOneGo(projectSymbolIndexInSteps(...project));

/**
 * Finds what is wrong in a file without a pause.
 *
 * @param file - What `diagnosticsInSteps` takes: the project, the file with its text, and how its blocks are read.
 * @returns The errors and warnings.
 */
export const computeDiagnostics = (...file: Parameters<typeof diagnosticsInSteps>): Diagnostic[] => inOneGo(diagnosticsInSteps(...file));

/**
 * Indexes a project of a test, of which only what matters there is said.
 *
 * @param rootFileId - The main file.
 * @param getContent - Finds the text of a file.
 * @param resolveInclude - Finds the file an include names.
 * @param activeFileId - The open file; the main file by default.
 * @param pathOf - Finds where a file is; nobody knows by default.
 * @param renderOptions - The settings of the project; none by default.
 * @param store - What is kept of an index before.
 * @returns The index.
 */
export function indexOf(
  rootFileId: string,
  getContent: IndexedProject['getContent'],
  resolveInclude: IndexedProject['resolveInclude'],
  activeFileId?: string,
  pathOf: IndexedProject['pathOf'] = () => null,
  renderOptions: ReadonlyMap<string, string> = new Map(),
  store?: ReadingStore,
): ProjectSymbolIndex {
  return buildProjectSymbolIndex({ rootFileId, getContent, resolveInclude, pathOf, renderOptions, ...(activeFileId !== undefined && { activeFileId }) }, store);
}
