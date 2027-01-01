import { isRenameInterrupted, isRenameRefused, type RenameSymbolInput, type RenameSymbolResult } from '@/lib/api/projects';

/** Renames a symbol in all files of a project. */
export type RenameSymbol = (projectId: string, input: RenameSymbolInput) => Promise<RenameSymbolResult>;

/** What tells one rename from another. */
type RenamedNames = Pick<RenameSymbolInput, 'symbolKind' | 'oldName' | 'newName'>;

const storageKey = (userId: string, projectId: string): string => `asciidocollab:stopped-renames:${userId}:${projectId}`;

/** Ends the question whose answer decides between going on with a stopped rename and leaving two symbols alone. */
const CONTINUE_QUESTION = 'An earlier rename of these names stopped before it reached every file. Go on with it? The two names become one.';

/** The server's advice to those who can not go on with a stopped rename. */
const BY_HAND = ' If an earlier try of this rename has stopped halfway, change the places that are left by hand.';

/**
 * Whether two requests rename the same symbol from and to the same names.
 *
 * @param a - One request.
 * @param b - The other one.
 * @returns True also where they differ in what else they ask for.
 */
export const isSameRename = (a: RenamedNames, b: RenamedNames): boolean =>
  a.symbolKind === b.symbolKind && a.oldName === b.oldName && a.newName === b.newName;

/**
 * Whether a request goes on with a rename that has reached some files, or takes it back.
 *
 * @param begun - The rename that has not reached all files.
 * @param next - The request.
 * @returns True for the same names in either direction.
 */
export const goesOnWith = (begun: RenamedNames, next: RenamedNames): boolean =>
  isSameRename(begun, next) || isSameRename(begun, { ...next, oldName: next.newName, newName: next.oldName });

function isRenamedNames(value: unknown): value is RenamedNames {
  return typeof value === 'object' && value !== null && 'symbolKind' in value && 'oldName' in value && 'newName' in value;
}

function readStopped(place: string): RenamedNames[] {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(place) ?? '[]');
    return Array.isArray(stored) ? stored.filter((entry) => isRenamedNames(entry)) : [];
  } catch {
    return [];
  }
}

function writeStopped(place: string, renames: readonly RenamedNames[]): void {
  try {
    if (renames.length === 0) sessionStorage.removeItem(place);
    else sessionStorage.setItem(place, JSON.stringify(renames));
  } catch { /* Without storage a stopped rename is forgotten, and the rename itself goes on. */ }
}

/**
 * Lets a rename that stopped at a file be repeated or taken back, also after the page was reloaded.
 *
 * Some files have the new name then and others the old one. Both are defined, so the server takes another try for a merge
 * of two symbols and refuses it, unless the request says that it continues. It can also be a merge by now: somebody put
 * the first rename right by hand and made another symbol of the name since. So a request is sent as it is first. When it
 * is refused, the user is asked; when it is made, nothing is left of the stopped one.
 *
 * @param renameSymbol - Sends the request.
 * @param userId - Whose renames are remembered, as another person can sign in in the same browser tab.
 * @returns The same function, which answers with a question where a stopped rename may have to be continued. A request
 *   that confirms that question, or says itself that it continues, is sent as one that does.
 */
export function continuingStoppedRenames(renameSymbol: RenameSymbol, userId: string): RenameSymbol {
  return async (projectId, input) => {
    const place = storageKey(userId, projectId);
    const others = () => readStopped(place).filter((begun) => !goesOnWith(begun, input));
    const { confirmed, ...request } = input;
    const isConfirmed = confirmed?.endsWith(CONTINUE_QUESTION) ?? false;
    const isContinued = isConfirmed || input.continues !== undefined;
    try {
      const result = await renameSymbol(projectId, isConfirmed ? { ...request, continues: 'repeat' } : input);
      const isOver = result.question === undefined && (!isContinued || result.warnings.length === 0);
      if (isOver) writeStopped(place, others());
      return result;
    } catch (error) {
      const { symbolKind, oldName, newName } = input;
      const isKnown = readStopped(place).some((begun) => goesOnWith(begun, input));
      if (isKnown && !isContinued && isRenameRefused(error)) {
        return { rewrittenFiles: 0, updatedReferences: 0, warnings: [], question: `${error.message.replace(BY_HAND, '')} ${CONTINUE_QUESTION}` };
      }
      if (isRenameInterrupted(error)) writeStopped(place, [...others(), { symbolKind, oldName, newName }]);
      throw error;
    }
  };
}
