import { UserId } from '../../value-objects/ids/user-id';
import { ProjectId } from '../../value-objects/ids/project-id';
import { ProjectMemberRepository } from '../../ports/project/project-member.repository';
import { FileNodeRepository } from '../../ports/file-tree/file-node.repository';
import { ProjectRepository } from '../../ports/project/project.repository';
import { ProjectFileStore } from '../../ports/storage/project-file-store';
import { CollaborativeContentEditor } from '../../ports/storage/collaborative-content-editor';
import type { LiveContentDeps, ScannedFile } from './live-content';
import { scanProject, type ProjectIds, type ProjectScanDeps } from './project-ids';
import { asksForRender, BY_HAND, differsByRender, judgeRename, PageNotes, TOO_LARGE, type Verdict } from './rename-check';
import { aboutId, type ProjectQuestion } from './project-question';
import type { RenderAttributesOf } from './project-render-options';
import { ProjectRenderConfigRepository } from '../../ports/project/project-render-config.repository';
import { stripLeadingSlash } from '../file-tree/reference-rewrite';
import { placesOfAttributes, type FoundUse, type Place } from '@asciidocollab/asciidoc-core';
import { applyEdits, FileToRewrite, RewriteFileDeps, goneWarning, rewriteFile } from './rewrite-file';
import { AuditLogRepository } from '../../ports/admin/audit-log.repository';
import { Logger } from '../../ports/observability/logger';
import { RequestContext } from '../../types/request-context';
import { recordAuthorizationDenial, recordAuditSuccess } from '../audit-recording';
import { AUDIT_SYMBOL_RENAMED } from '../../audit-actions';
import { PermissionDeniedError } from '../../errors/common/permission-denied';
import type { TextEdit } from '../../text/carry-over';
import { ValidationError } from '../../errors/common/validation-error';
import { RenameInterruptedError } from '../../errors/content/rename-interrupted';
import { DomainError } from '../../errors/domain-error';
import { Result } from '../../types/result';
import { RenamableSymbolKind, isValidNewName } from './rename-symbol-validation';
import { anchorNames, attributeNames, isNamed, NAMES_ATTRIBUTE, ownDefinitions, placesOfEdits, usesAttribute, xrefAnchorId, type NamesInFile } from './rename-symbol-rewrite';

export type { RenamableSymbolKind } from './rename-symbol-validation';

/** Each kind of symbol as the refusal of a taken name calls it, with its article. */
const SYMBOL_WITH_ARTICLE: Record<RenamableSymbolKind, string> = {
  anchor: 'an anchor',
  attribute: 'an attribute',
};

/** How many lines are read at most for the pages before a rename, and for those after it: a large book is read for the page and for the PDF. */
const MOST_LINES_COMPARED = 2_500_000;

/** Input for {@link RenameSymbolUseCase}. */
export interface RenameSymbolInput {
  /** Whether the symbol is a block/section anchor (`<<id>>`) or a document attribute (`{attr}`). */
  symbolKind: RenamableSymbolKind;
  /** The current symbol name (id or attribute name). */
  oldName: string;
  /** The replacement name. */
  newName: string;
  /**
   * When true, the document already carries the new-name DEFINITION (the author renamed it in the
   * editor, feature 033) and only the lingering old-name references need rewriting. The scan must
   * therefore NOT treat the expected new-name definition as a merge conflict. Collision safety for
   * this mode is enforced by the caller (the in-editor suggestion blocks a genuine collision).
   * Defaults to false — the normal rename renames the definition too and guards against merges.
   */
  definitionAlreadyRenamed?: boolean;
  /**
   * In `definitionAlreadyRenamed` mode, whether the retyped definition is a section heading (its id is
   * a derived section id) rather than an explicit anchor/attribute. It matters for the new-name merge
   * count: a section is never counted (it is per-document and not rewritten), so the author's own
   * retyped heading contributes 0 — meaning ANY other rewritable definition of the new name is a
   * genuine collision. For a retyped anchor/attribute the author's own contributes 1, so the guard
   * only trips on a second. Lets the server reach the same collision verdict the client does instead
   * of being off by one for headings. Defaults to false. Ignored outside `definitionAlreadyRenamed`.
   */
  renamedDefinitionIsSection?: boolean;
  /**
   * In `definitionAlreadyRenamed` mode, the id of the file whose title was retyped. Of two titles there with the old text
   * the first had the id, so when that one was retyped the references in the file go along. Only compared.
   */
  renamedDefinitionFileId?: string;
  /**
   * Set where this repeats a rename that has reached only some files, or takes one back. What the page shows in between is
   * no measure for either, so that nothing is compared. A repeat finds both names defined, by what was renamed before.
   */
  continues?: 'repeat' | 'undo';
  /** The question that the same rename was answered with, to which the user has said yes. */
  confirmed?: string;
}

/** Outcome of a successful rename. */
export interface RenameSymbolOutcome {
  /** How many files were edited. */
  rewrittenFiles: number;
  /** How many individual occurrences (definitions + references) were rewritten. */
  updatedReferences: number;
  /** Any occurrences that could not be safely rewritten (best-effort). */
  warnings: string[];
  /** What the user has to say yes to first. Nothing is written then. */
  question?: string;
}

/** What the uses of a file say of the rename of an attribute. They are not kept: a book can have hundreds of thousands. */
interface AttributesInFile {
  /** The places that have the new name. */
  readonly taken: readonly FoundUse[];
  /** Whether the old name gets a value, or has one. */
  readonly hasValue: boolean;
  readonly asksForRender: boolean;
}

/** Looks through uses for what a rename has to know of them. */
const attributesIn = (uses: readonly FoundUse[], oldName: string, newName: string): AttributesInFile => ({
  // A name that changes in its case alone is not another one.
  taken: isNamed(oldName)(newName) ? [] : uses.filter(usesAttribute(newName)),
  hasValue: uses.filter(usesAttribute(oldName)).some(({ kind, value, isSetInPdf }) => kind === 'definition' || isSetInPdf === true || typeof value === 'string'),
  asksForRender: uses.some((use) => asksForRender(use)),
});

/** A file with the names a rename is about. */
interface FileOfRename {
  readonly file: ScannedFile;
  readonly names: NamesInFile;
  readonly attributes: AttributesInFile;
}

/** What a rename has to know of a project. */
function questionOf({ symbolKind, oldName, newName }: RenameSymbolInput, notes: PageNotes | null): ProjectQuestion {
  if (symbolKind === 'anchor') return { ids: [oldName, newName].map((name) => aboutId(name, (target) => xrefAnchorId(target) === oldName)) };
  const isMeant = (name: string): boolean => isNamed(oldName)(name) || isNamed(newName)(name);
  return {
    uses: {
      isAsked: (use) => (NAMES_ATTRIBUTE.has(use.kind) && isMeant(use.name)) || asksForRender(use),
      placesIn: placesOfAttributes((name) => isMeant(name) || differsByRender(name)),
    },
    ...(notes && { keepOfBook: notes.keepUses }),
  };
}

/** What has the old name of an attribute after its rename, as a rename changes only documents. */
function leftBehind(projectIds: ProjectIds, oldName: string): string[] {
  const others = [...projectIds.usesInOthers].filter(([, uses]) => uses.some(usesAttribute(oldName)));
  return [
    ...(projectIds.renderOptions.has(oldName.toLowerCase()) ? [`The project's settings still set "${oldName}".`] : []),
    ...others.map(([fileId]) => `${projectIds.pathOf(fileId)} uses {${oldName}} as well and was not changed.`),
  ];
}

/**
 * Renames a section id / block anchor or a document attribute and rewrites every
 * `<<id>>` / `xref:` / `{attr}` reference to it across the project's documents
 * The match is by name across the project's document tree — the
 * same project-wide resolution scope as `FindReferencesUseCase`.
 *
 * Authorization is enforced here (Constitution: permission checks in use cases):
 * because the rename WRITES content in (possibly unopened) files, the caller must
 * be a project editor or owner. To avoid silently merging two distinct symbols,
 * the rename is refused when `newName` is already defined elsewhere (
 * warn before breaking). Each file's edits are computed first and only applied
 * once the whole project has been scanned and found conflict-free, and once the page and the
 * PDF of an attribute rename were compared with those before it.
 *
 * This file is a thin orchestrator: new-name validation lives in
 * `rename-symbol-validation`, the scan/apply/conflict text logic in
 * `rename-symbol-rewrite`, and the comparison of the pages in `rename-check`; RBAC, persistence and audit logging stay here.
 */
export class RenameSymbolUseCase {
  /** Initializes the use case with the repositories, file store and audit log it needs. */
  constructor(
    private readonly projectMemberRepo: ProjectMemberRepository,
    private readonly fileNodeRepo: FileNodeRepository,
    private readonly fileStore: ProjectFileStore,
    private readonly auditLogRepo: AuditLogRepository,
    private readonly logger?: Logger,
    // Optional collab-safety dependencies. When `documentRepo` + `collaborativeContentEditor` are
    // supplied, a file open in a live room is rewritten through the Yjs source of truth instead of
    // the file store (avoids the live-clobber bug where the next writeback reverts a direct write).
    // When `collaborativeContentReader` is also supplied, the SCAN reads that file's live Yjs
    // content (what the editor shows) instead of the possibly-stale file store, so a symbol the
    // user just typed but has not saved is found and renamed.
    private readonly documentRepo?: LiveContentDeps['documentRepo'],
    private readonly collaborativeContentEditor?: CollaborativeContentEditor,
    private readonly collaborativeContentReader?: LiveContentDeps['collaborativeContentReader'],
    // Optional: the project repository, read only for the configured main file id. When supplied and
    // a main file is set, section ids are derived with the id-generation attributes each file
    // inherits from its ancestors (`idprefix`/`idseparator`/`sectids`), so the scan and its merge
    // guard see the same section ids the preview and editor do.
    private readonly projectRepo?: Pick<ProjectRepository, 'findById'>,
    // Optional: the project's render options, which decide conditional regions as they do in the render
    // (an `ifeval` on a project `doctype`) when the walk works out what each file inherits.
    private readonly renderConfigRepo?: Pick<ProjectRenderConfigRepository, 'findByProjectId'>,
    private readonly renderAttributes?: RenderAttributesOf,
  ) {}

  /**
   * Renames `oldName` to `newName` across the project.
   *
   * @param actorId - The user requesting the rename (must be editor/owner).
   * @param projectId - The project to refactor.
   * @param input - The symbol kind and old/new names.
   * @param context - Optional request origin for audit metadata.
   * @returns The rename outcome, or a typed domain error.
   */
  async execute(
    actorId: UserId,
    projectId: ProjectId,
    input: RenameSymbolInput,
    context?: RequestContext,
  ): Promise<Result<RenameSymbolOutcome, DomainError>> {
    const membership = await this.projectMemberRepo.findByCompositeKey(projectId, actorId);
    const role = membership?.role.value;
    if (role !== 'owner' && role !== 'editor') {
      await recordAuthorizationDenial(this.auditLogRepo, {
        actorId,
        projectId,
        resourceType: 'Project',
        resourceId: projectId.value,
        reason: 'not_authorized',
        context,
      }, this.logger);
      return { success: false, error: new PermissionDeniedError() };
    }

    const { symbolKind, oldName, newName, definitionAlreadyRenamed = false, renamedDefinitionIsSection = false, renamedDefinitionFileId, continues, confirmed } = input;
    if (!isValidNewName(symbolKind, newName)) {
      return { success: false, error: new ValidationError(`Invalid ${symbolKind} name: "${newName}"`) };
    }

    if (oldName === newName) {
      return { success: true, value: { rewrittenFiles: 0, updatedReferences: 0, warnings: [] } };
    }

    const nodes = await this.fileNodeRepo.findByProjectId(projectId);

    // First pass: scan every document, count the definitions of both names, and find the places of the old one.
    // Content is read LIVE for files open in a collab room (see resolveFileContents),
    // so a symbol typed in the editor but not yet saved is still found.
    const contentDeps = this.contentDeps();
    // The search reads the page of before, unless the author has changed the definition already.
    const notes = symbolKind === 'attribute' && continues === undefined && !definitionAlreadyRenamed ? new PageNotes(input) : null;
    const { scanned, projectIds } = await scanProject(contentDeps, projectId, nodes.toSorted((a, b) => a.path.value.localeCompare(b.path.value)), questionOf(input, notes));
    const find = async (fileId: string, content: string): Promise<Omit<FileOfRename, 'file'>> => {
      const ids = projectIds.with(fileId, content);
      const uses = symbolKind === 'attribute' ? await ids.usesIn(fileId) : [];
      const names = symbolKind === 'attribute'
        ? attributeNames(content, uses, oldName, newName)
        : anchorNames(content, await ids.idsIn(fileId), oldName, newName, definitionAlreadyRenamed && fileId === renamedDefinitionFileId);
      return { names: { ...names, edits: await ids.withUnderlines(fileId, names.edits) }, attributes: attributesIn(uses, oldName, newName) };
    };
    const files: FileOfRename[] = [];
    for (const file of scanned) files.push({ file, ...(await find(file.node.id.value, file.content)) });
    if (projectIds.unread.size > 0) return { success: false, error: new ValidationError(TOO_LARGE.text) };

    const oldDefinitions = files.reduce((sum, { names }) => sum + names.oldDefinitions, 0);
    const newDefinitions = files.reduce((sum, { names }) => sum + names.newDefinitions, 0);
    // An attribute can be renamed to one that is only defined elsewhere: what that makes of the page is seen below. The id
    // of a title is taken as well, but in its own file alone: another title there may have it after the author has retyped
    // the definition.
    // In definition-already-renamed mode the expected number of new-name definitions is exactly the author's own: 1 for a
    // retyped anchor/attribute, but 0 for a retyped section HEADING. Anything beyond that is a genuine collision (a
    // pre-existing one, or one that raced in between the client's check and this write), so the server rejects a merge
    // on its own rather than trusting the caller's flag.
    // A repeat finds what the first try has renamed, and a name that changes in its case alone is the same for an attribute.
    const canBeBoth = continues === 'repeat' || (symbolKind === 'attribute' && isNamed(oldName)(newName));
    const isMerge = !canBeBoth && (definitionAlreadyRenamed
      ? oldDefinitions > 0 || newDefinitions > (renamedDefinitionIsSection ? 0 : 1)
      : (symbolKind === 'attribute' ? oldDefinitions > 0 && newDefinitions > 0 : newDefinitions > 0 || files.some(({ names }) => names.isIdOfTitle)));
    if (isMerge) {
      return {
        success: false,
        error: new ValidationError(`Cannot rename to "${newName}": ${SYMBOL_WITH_ARTICLE[symbolKind]} with that name already exists${definitionAlreadyRenamed ? '' : `.${BY_HAND}`}`),
      };
    }

    if (symbolKind === 'attribute' && continues === undefined) {
      const verdict = projectIds.isComplete ? await this.compare(projectIds, files, input, notes) : TOO_LARGE;
      if (verdict?.kind === 'refused') return { success: false, error: new ValidationError(verdict.text) };
      if (verdict !== null && verdict.text !== confirmed) return { success: true, value: { rewrittenFiles: 0, updatedReferences: 0, warnings: [], question: verdict.text } };
    }

    // Second pass: apply the staged edits. A file that is a live collaborative Document is
    // rewritten through the Yjs source of truth, not the file store: a direct file-store write
    // would be invisible to anyone editing it live AND overwritten by the next Yjs writeback,
    // silently reverting the rename (the same hazard the file-rename reference rewrite guards
    // against). Files never opened collaboratively keep the direct file-store path. Only the places found
    // are changed, also when someone types between the scan and the write (see `rewriteFile`).
    let updatedReferences = 0;
    let rewrittenFiles = 0;
    const warnings: string[] = [];
    for (const { file: { node, ...scannedText }, names: { edits } } of files) {
      if (edits.length === 0) continue;
      const path = stripLeadingSlash(node.path.value);
      const scan = async (content: string): Promise<readonly TextEdit[]> => {
        const { names } = await find(node.id.value, content);
        return names.edits;
      };
      const staged: FileToRewrite = { node, scanned: scannedText, edits, scan };
      const outcome = await rewriteFile(contentDeps, projectId, staged);
      if (outcome.kind === 'left') {
        // The files before it stay renamed, but the rename as a whole failed and can be tried again.
        if (outcome.error && rewrittenFiles > 0) return { success: false, error: new RenameInterruptedError(outcome.error) };
        if (outcome.error) throw outcome.error;
        warnings.push(`Could not rename in ${path}: ${outcome.reason}.`);
        continue;
      }
      const gone = goneWarning(outcome, path);
      if (gone !== null) warnings.push(gone);
      updatedReferences += outcome.places;
      rewrittenFiles += 1;
    }
    // Whoever repeats or takes back a rename knows it already.
    if (symbolKind === 'attribute' && continues === undefined) warnings.push(...leftBehind(projectIds, oldName));

    await recordAuditSuccess(this.auditLogRepo, {
      actorId,
      projectId,
      action: AUDIT_SYMBOL_RENAMED,
      resourceType: 'Project',
      resourceId: projectId.value,
      metadata: { symbolKind, oldName, newName, rewrittenFiles },
      context,
    }, this.logger);

    return { success: true, value: { rewrittenFiles, updatedReferences, warnings } };
  }

  /** Finds what an attribute rename makes of the page and the PDF. */
  private async compare(projectIds: ProjectIds, files: readonly FileOfRename[], { oldName, newName, definitionAlreadyRenamed }: RenameSymbolInput, notes: PageNotes | null): Promise<Verdict> {
    const textsBefore = new Map<string, string>();
    const textsAfter = new Map<string, string>();
    const all = [...files.map(({ attributes }) => attributes), ...[...projectIds.usesInOthers.values()].map((uses) => attributesIn(uses, oldName, newName))];
    let taken = all.flatMap((attributes) => attributes.taken);
    const edited: Place[] = [];
    for (const { file: { node, content }, attributes, names: { edits } } of files) {
      if (edits.length > 0) textsAfter.set(node.id.value, applyEdits(content, edits));
      // The page of before is that with the old name at the one definition the author has retyped.
      const [retyped] = definitionAlreadyRenamed === true ? ownDefinitions(content, attributes.taken, isNamed(newName)) : [];
      const above = retyped?.place.from ?? Infinity;
      for (const place of placesOfEdits(content, edits, oldName)) edited.push({ ...place, file: node.id.value, from: place.from + (place.from < above ? 0 : oldName.length - newName.length) });
      if (retyped === undefined) continue;
      textsBefore.set(node.id.value, applyEdits(content, [{ ...retyped.place, insert: oldName }]));
      taken = taken.filter((use) => use !== retyped);
    }
    const documents = await projectIds.documentsWith(new Set([...textsBefore.keys(), ...textsAfter.keys()]));
    const page = notes && await projectIds.bookPage();
    projectIds.letGo();
    return judgeRename({
      oldName, newName, taken, documents, edited, known: page && notes && { page, notes },
      before: projectIds.withTexts(textsBefore, MOST_LINES_COMPARED), after: projectIds.withTexts(textsAfter, MOST_LINES_COMPARED),
      hasValue: textsBefore.size > 0 || all.some(({ hasValue }) => hasValue),
      asksForRender: all.some(({ asksForRender: asks }) => asks),
    });
  }

  /** Assembles what {@link scanProject} and {@link rewriteFile} work with. */
  private contentDeps(): RewriteFileDeps & ProjectScanDeps {
    const { fileNodeRepo, fileStore, documentRepo, collaborativeContentReader, logger, collaborativeContentEditor, projectRepo, renderConfigRepo, renderAttributes } = this;
    return { fileNodeRepo, fileStore, documentRepo, collaborativeContentReader, logger, collaborativeContentEditor, projectRepo, renderConfigRepo, renderAttributes };
  }
}
