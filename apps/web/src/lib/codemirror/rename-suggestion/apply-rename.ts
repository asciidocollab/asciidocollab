import { isRenameInterrupted, type RenameSymbolInput, type RenameSymbolKind, type RenameSymbolResult } from '@/lib/api/projects';
import type { AppliedRefactor, RefactorResult } from './types';

/**
 * Apply a rename refactor and expose its single-action undo.
 *
 * The rewrite reuses the existing project-wide `renameSymbol` endpoint (already Hocuspocus-aware and
 * audited) — no parallel apply path. Only the USAGES are rewritten; the definition already
 * carries the new name because the author typed it. Undo re-runs the same reused rename in
 * the opposite direction over the same file set, restoring the prior names in one action.
 */

/** Dependencies for {@link applyRename} — the rename call is injected so it is testable. */
export interface ApplyRenameDeps {
  /** The project to refactor. */
  projectId: string;
  /** The reused endpoint's symbol kind (anchor or attribute). */
  symbolKind: RenameSymbolKind;
  /** Whether the renamed definition is a section heading (its id is a derived section id). */
  renamedDefinitionIsSection: boolean;
  /** The file the definition stands in. */
  definitionFileNodeId: string;
  /** Whether an earlier try of this rename may have reached some files. */
  retry: boolean;
  /** The question this rename was answered with, once the author has said yes to it. */
  confirmed?: string;
  /** The name to rewrite from. */
  oldName: string;
  /** The name to rewrite to. */
  newName: string;
  /**
   * Injected project-wide rename (the reused `renameSymbol`).
   *
   * @param projectId - The project to refactor.
   * @param input - The rename request.
   * @returns The rename outcome.
   */
  renameSymbol: (projectId: string, input: RenameSymbolInput) => Promise<RenameSymbolResult>;
}

/**
 * Maps the reused endpoint's result onto the editor-facing {@link RefactorResult}.
 *
 * @param raw - The rename endpoint's raw result.
 * @returns The editor-facing refactor result.
 */
function toRefactorResult(raw: RenameSymbolResult): RefactorResult {
  return {
    rewrittenReferences: raw.updatedReferences,
    rewrittenFiles: raw.rewrittenFiles,
    warnings: raw.warnings,
    question: raw.question,
  };
}

/**
 * Rewrite every usage of `oldName` to `newName` across the project and return the outcome plus an
 * undo that reverses it as a single action.
 *
 * @param deps - The project/kind/names plus the injected rename function.
 * @returns The forward result and a single-action undo.
 */
export async function applyRename(deps: ApplyRenameDeps): Promise<AppliedRefactor> {
  const { projectId, symbolKind, renamedDefinitionIsSection, definitionFileNodeId, retry, confirmed, oldName, newName, renameSymbol } = deps;
  // Forward: the author already retyped the definition, so only the old-name references remain to
  // rewrite (definitionAlreadyRenamed). `renamedDefinitionIsSection` lets the server independently
  // reach the same collision verdict for a heading (whose retyped definition it never counts). Undo is
  // a normal rename of the new name back to the old, which takes the definition along, so it needs
  // neither flag. Once the definition carries the old name again (an undo that left other places
  // unchanged), another try has to say so, or the server would refuse the old name as taken. An undo and
  // a retry also say what they continue, as the page in between is no measure for them.
  const raw = await renameSymbol(projectId, {
    symbolKind,
    oldName,
    newName,
    definitionAlreadyRenamed: true,
    renamedDefinitionIsSection,
    // Of two headings with one text the first has the id, so the server has to know which file to look in.
    ...(renamedDefinitionIsSection && { renamedDefinitionFileId: definitionFileNodeId }),
    ...(retry && { continues: 'repeat' }),
    ...(confirmed !== undefined && { confirmed }),
  });
  // While a rename has not reached all places, in either direction, both names are defined.
  let isHalfDone = raw.warnings.length > 0;
  return {
    result: toRefactorResult(raw),
    undo: async (definitionRestored) => {
      try {
        const undone = await renameSymbol(projectId, {
          symbolKind,
          oldName: newName,
          newName: oldName,
          continues: isHalfDone ? 'repeat' : 'undo',
          ...(definitionRestored && { definitionAlreadyRenamed: true }),
        });
        isHalfDone = undone.warnings.length > 0;
        return toRefactorResult(undone);
      } catch (error) {
        isHalfDone ||= isRenameInterrupted(error);
        throw error;
      }
    },
  };
}
