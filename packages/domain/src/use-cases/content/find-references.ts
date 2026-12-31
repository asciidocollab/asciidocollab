import { UserId } from '../../value-objects/ids/user-id';
import { ProjectId } from '../../value-objects/ids/project-id';
import { FileNodeId } from '../../value-objects/ids/file-node-id';
import { ProjectMemberRepository } from '../../ports/project/project-member.repository';
import { FileNodeRepository } from '../../ports/file-tree/file-node.repository';
import { ProjectRepository } from '../../ports/project/project.repository';
import { ProjectFileStore } from '../../ports/storage/project-file-store';
import { Logger } from '../../ports/observability/logger';
import { TextRange, ProjectSymbol } from '../../types/asciidoc';
import { definitionSymbols, placesOfAttributes, type FoundUse } from '@asciidocollab/asciidoc-core';
import { PermissionDeniedError } from '../../errors/common/permission-denied';
import { DomainError } from '../../errors/domain-error';
import { Result } from '../../types/result';
import { stripLeadingSlash } from '../file-tree/reference-rewrite';
import type { LiveContentDeps } from './live-content';
import { scanProject, type ProjectScanDeps } from './project-ids';
import { aboutId } from './project-question';
import { isNamed, usesAttribute, xrefAnchorId } from './rename-symbol-rewrite';
import type { RenderAttributesOf } from './project-render-options';
import { ProjectRenderConfigRepository } from '../../ports/project/project-render-config.repository';

/** The kind of a usage: a reference, a condition that asks for the attribute, or the symbol's own definition site. */
export type UsageKind = 'xref' | 'attributeRef' | 'condition' | 'definition';

/**
 * Which family of symbol to find: an id/anchor (matched by `[[id]]` definitions
 * and `<<id>>`/`xref:…#id` references) or an attribute (`:attr:` definitions and
 * `{attr}` references). When omitted, both families are returned.
 */
export type FindSymbolKind = 'anchor' | 'attribute';

/** A single usage of a symbol within a project file (find-usages). */
export interface ReferenceUsage {
  /** The file containing the usage. */
  fileNodeId: FileNodeId;
  /** The file's project-relative path (no leading slash). */
  path: string;
  /** The kind of usage: a reference, a `condition` (`ifdef::attr[]`), or `definition` for the declaring `[[id]]`/`:attr:`/`{set:attr:…}`/heading. */
  kind: UsageKind;
  /**
   * For a `definition` usage, which kind of definition it is — a derived section id, an explicit
   * anchor, or an attribute. A rename never rewrites a `section` heading (only references and
   * explicit-anchor/attribute definitions), so a consumer distinguishing "would this rename touch it"
   * needs this: two independent headings sharing a derived id are distinct symbols. Absent for
   * non-definition usages.
   */
  definitionKind?: ProjectSymbol['kind'];
  /** The usage's location within its file. */
  range: TextRange;
}

/** All usages of a symbol, as far as somebody has looked for them. */
export interface FoundUsages {
  /** The usages, ascending by file then offset. */
  readonly usages: readonly ReferenceUsage[];
  /** False when the project is so large that some includes were left out, so that some usages may be missing. */
  readonly isComplete: boolean;
}

/** Each use of an attribute as the kind of a usage. */
const KINDS_OF_USE: Partial<Readonly<Record<FoundUse['kind'], UsageKind>>> = { reference: 'attributeRef', condition: 'condition' };

/**
 * Project-wide find-usages for a section id, block anchor, or attribute
 * scans every AsciiDoc file in the project and returns each
 * `<<id>>` / `xref:…#id` / `{attr}` reference to the given name, and each condition on it. RBAC is
 * enforced here (Constitution: authorization in use cases): a non-member is
 * denied before any content is read.
 */
export class FindReferencesUseCase {
  /** Initializes the use case with the repositories and file store it needs. */
  constructor(
    private readonly projectMemberRepo: ProjectMemberRepository,
    private readonly fileNodeRepo: FileNodeRepository,
    private readonly fileStore: ProjectFileStore,
    // Optional: when both are supplied, a file open in a live collab room is scanned using its
    // live Yjs content (what the editor shows) instead of the possibly-stale file store, so a
    // symbol the user just typed but has not saved is found.
    private readonly documentRepo?: LiveContentDeps['documentRepo'],
    private readonly collaborativeContentReader?: LiveContentDeps['collaborativeContentReader'],
    private readonly logger?: Logger,
    // Optional: the project repository, read only for the configured main file id. When supplied and
    // a main file is set, section ids are derived with the id-generation attributes each file
    // inherits from its ancestors (`idprefix`/`idseparator`/`sectids`), so an xref to a
    // parent-prefixed section id resolves — matching the preview and the editor's symbol index.
    private readonly projectRepo?: Pick<ProjectRepository, 'findById'>,
    // Optional: the project's render options, which decide conditional regions as they do in the render
    // (an `ifeval` on a project `doctype`) when the walk works out what each file inherits.
    private readonly renderConfigRepo?: Pick<ProjectRenderConfigRepository, 'findByProjectId'>,
    private readonly renderAttributes?: RenderAttributesOf,
  ) {}

  /**
   * Lists every reference to `symbolName` across the project's documents.
   *
   * @param actorId - The user requesting usages (must be a project member).
   * @param projectId - The project to scan.
   * @param symbolName - The section id / anchor / attribute name to find.
   * @param symbolKind - Restrict results to ids/anchors or attributes; when
   *   omitted, both families are returned (so an id and an attribute that share
   *   a name both appear).
   * @returns The matching usages (ascending by file then offset), or
   *   `PermissionDeniedError` when the actor is not a project member.
   */
  async execute(
    actorId: UserId,
    projectId: ProjectId,
    symbolName: string,
    symbolKind?: FindSymbolKind,
  ): Promise<Result<FoundUsages, DomainError>> {
    const member = await this.projectMemberRepo.findByCompositeKey(projectId, actorId);
    if (!member) {
      return { success: false, error: new PermissionDeniedError() };
    }

    const nodes = await this.fileNodeRepo.findByProjectId(projectId);
    const isAsked = usesAttribute(symbolName);
    const { scanned, projectIds } = await scanProject(this.scanDeps(), projectId, nodes.toSorted((a, b) => a.path.value.localeCompare(b.path.value)), {
      ...(symbolKind !== 'anchor' && { uses: { isAsked, placesIn: placesOfAttributes(isNamed(symbolName)) } }),
      ...(symbolKind !== 'attribute' && { ids: [aboutId(symbolName, (target) => xrefAnchorId(target) === symbolName)] }),
    });

    const usages: ReferenceUsage[] = [];

    for (const { node } of scanned) {
      const place = { fileNodeId: node.id, path: stripLeadingSlash(node.path.value) };
      // Per-file matches, kept in document order so navigation lists read top-to-bottom.
      const inFile: ReferenceUsage[] = [];
      if (symbolKind !== 'attribute') {
        const { symbols, references } = await projectIds.idsIn(node.id.value);
        // The defining `[[id]]` / heading itself is a usage too, so a symbol that is declared but not (yet) referenced
        // still shows up — otherwise find-usages reports "not found" for it.
        // `definitionSymbols` is the single authority for what counts as a definition: it collapses the
        // section/anchor namespace overlap (a heading's auto id is an anchor-family definition unless an
        // explicit `[[id]]`/`[#id]` already declares that id).
        for (const { kind, name, range } of definitionSymbols([...symbols], 'anchor')) if (name === symbolName) inFile.push({ ...place, kind: 'definition', definitionKind: kind, range });
        for (const { target, range, leadsToFile } of references) if (!leadsToFile && xrefAnchorId(target) === symbolName) inFile.push({ ...place, kind: 'xref', range });
      }
      if (symbolKind !== 'anchor') {
        const uses = await projectIds.usesIn(node.id.value);
        for (const use of uses.filter((each) => isAsked(each))) {
          const kind = KINDS_OF_USE[use.kind] ?? 'definition';
          inFile.push({ ...place, kind, ...(kind === 'definition' && { definitionKind: 'attribute' }), range: use.whole });
        }
      }

      inFile.sort((a, b) => a.range.from - b.range.from);
      for (const usage of inFile) usages.push(usage);
    }

    return { success: true, value: { usages, isComplete: projectIds.isComplete } };
  }

  /** Assembles what {@link scanProject} reads from. */
  private scanDeps(): ProjectScanDeps {
    const { fileStore, documentRepo, collaborativeContentReader, logger, projectRepo, renderConfigRepo, renderAttributes } = this;
    return { fileStore, documentRepo, collaborativeContentReader, logger, projectRepo, renderConfigRepo, renderAttributes };
  }
}
