import { buildIncludeGraph } from '@asciidocollab/asciidoc-core';
import { RENDER_INTRINSIC_ATTRIBUTES } from '../asciidoc/render-intrinsics';
import { pause } from '../steps';

/** Hard bound on fixpoint passes; each pass fetches ≥1 new file, so this can never be hit in practice. */
const MAX_PASSES = 1000;

/** Inputs to {@link fetchReachableContent}. */
export interface FetchReachableContentOptions {
  /** Root of the include tree to walk. */
  rootFileId: string;
  /**
   * Returns a file's already-known (cached or live-overlay) content, or null.
   *
   * @param fileId - The file whose known content is wanted.
   */
  readContent: (fileId: string) => string | null;
  /**
   * Resolves an include target (relative to a file) to a file id, or null.
   *
   * @param fromFileId - The file the include directive lives in.
   * @param target - The include target path.
   */
  resolveInclude: (fromFileId: string, target: string) => string | null;
  /**
   * Whether a file has to be asked for.
   *
   * @param fileId - One the root reaches.
   */
  needs: (fileId: string) => boolean;
  /**
   * Asks the server for files. Resolves once each is known, or has failed.
   *
   * @param fileIds - Those that are needed.
   */
  fetchContents: (fileIds: readonly string[]) => Promise<void>;
  /** Says that the build is given up; the walk then ends early. */
  signal: AbortSignal;
  /**
   * What decides conditional regions in each render the files are read for (the HTML preview's, the
   * PDF's), with the project's render options over the renderer's own attributes: a file any of them
   * reaches is fetched. The HTML preview's intrinsics alone by default.
   */
  gatingSeeds?: readonly ReadonlyMap<string, string>[];
}

/**
 * Fetches every file reachable from the root through the cycle-guarded include walk, each at most once.
 *
 * Runs a fixpoint: each pass builds the include graph from the content known by now, and asks for what it reaches and
 * needs. It ends after as many passes as includes are deep.
 *
 * @param options - {@link FetchReachableContentOptions}.
 * @returns Resolves true when the walk completed, false when it was given up.
 */
export async function fetchReachableContent({
  rootFileId,
  readContent,
  resolveInclude,
  needs,
  fetchContents,
  signal,
  gatingSeeds = [RENDER_INTRINSIC_ATTRIBUTES],
}: FetchReachableContentOptions): Promise<boolean> {
  const asked = new Set<string>();
  for (let pass = 0; pass < MAX_PASSES && !signal.aborted; pass += 1) {
    // Gate each render's walk as the symbol index, effective-offset walk, and preview assembler gate it
    // (an `ifdef::backend-html5[]` include is reachable) — otherwise a file a render reaches is never
    // fetched yet wanted by every consumer of that render.
    const reached = new Set<string>();
    for (const seed of gatingSeeds) {
      for (const id of buildIncludeGraph(rootFileId, readContent, resolveInclude, seed).nodes) reached.add(id);
      await pause();
    }
    const wanted = [...reached].filter((id) => !asked.has(id) && needs(id));
    if (wanted.length === 0) break;
    for (const id of wanted) asked.add(id);
    await fetchContents(wanted);
  }
  return !signal.aborted;
}
