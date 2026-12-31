import type { ProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import type { ReadingStore } from '@/lib/codemirror/reading-store';
import { indexOf } from './index-of';

/** What a project of a test has beside its files. */
interface Options {
  /** The open file; the first one by default. */
  readonly open?: string;
  /** The settings of the project. */
  readonly attributes?: Readonly<Record<string, string>>;
  /** What is kept of an index before. */
  readonly known?: ReadingStore;
}

/**
 * Indexes a project whose files go by their paths. The first one is the main file.
 *
 * @param files - Their texts, null where one is not known yet.
 * @param options - What else it has.
 * @returns The index.
 */
export function projectOf(files: Readonly<Record<string, string | null>>, { open, attributes = {}, known }: Options = {}): ProjectSymbolIndex {
  const [root] = Object.keys(files);
  const settings = new Map(Object.entries(attributes));
  return indexOf(root, (id) => files[id] ?? null, (_from, target) => (target in files ? target : null), open ?? root, (id) => id, settings, known);
}
