/** How deep includes can be read: more than Asciidoctor follows. */
const MAX_PASSES = 1000;

/** What {@link fetchReachableContent} needs to know. */
export interface FetchReachableContentOptions {
  /**
   * Finds the files the document is made of, as far as its texts are known by now.
   *
   * @returns Their ids, those among them whose text is still missing.
   */
  readonly findFiles: () => Promise<readonly string[] | null>;
  /**
   * Whether a file has to be asked for.
   *
   * @param fileId - One of these files.
   */
  readonly needs: (fileId: string) => boolean;
  /**
   * Asks the server for files. Resolves once each is known, or has failed.
   *
   * @param fileIds - Those that are needed.
   */
  readonly fetchContents: (fileIds: readonly string[]) => Promise<void>;
  /** Says that nobody waits for the files any more. */
  readonly signal: AbortSignal;
}

/**
 * Fetches every file a document is made of, each at most once. What a file includes is known when it is there, so that
 * there are as many rounds as includes are deep.
 *
 * @param options - {@link FetchReachableContentOptions}.
 * @returns True when all files were asked for, false when it was given up.
 */
export async function fetchReachableContent({ findFiles, needs, fetchContents, signal }: FetchReachableContentOptions): Promise<boolean> {
  const asked = new Set<string>();
  for (let pass = 0; pass < MAX_PASSES && !signal.aborted; pass++) {
    const wanted = (await findFiles() ?? []).filter((id) => !asked.has(id) && needs(id));
    if (wanted.length === 0) break;
    for (const id of wanted) asked.add(id);
    await fetchContents(wanted);
  }
  return !signal.aborted;
}
