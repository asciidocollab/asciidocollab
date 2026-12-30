import { flatGatingScope, renderGatingAttributes, RENDER_INTRINSIC_ATTRIBUTES } from '@asciidocollab/asciidoc-core';
import type { AgentGrant } from '../../entities/agent/agent-grant';
import type { FileNode } from '../../entities/file-node';
import type { FileNodeRepository } from '../../ports/file-tree/file-node.repository';
import type { ProjectRenderConfigRepository } from '../../ports/project/project-render-config.repository';
import type { CollaborativeReadError, EditAnchor } from '../../ports/storage/collaborative-document-service';
import type { Result } from '../../types/result';
import { projectRenderOptions, type RenderAttributesOf } from '../content/project-render-options';
import type { KeptOutline, KeptOutlines, SectionLines } from './kept-outlines';

/** Where a change or a claim of an agent applies. */
export type AgentAnchor =
  | EditAnchor
  | {
      /** A section, by the id its outline gives it. */
      readonly kind: 'section';
      /** Section id. */
      readonly id: string;
    };

/** One section of a file with the lines it spans. */
export interface SpannedSection extends SectionLines {
  /** 0 for the title of the document, 1 for that of a chapter, and so on without an end. */
  readonly level: number;
  /** Its title as a list of contents shows it: without markup, and with the attribute references replaced. */
  readonly title: string;
}

/** The outline of a file for one agent. */
export interface AgentOutline extends Pick<KeptOutline, 'included' | 'unread' | 'mayMissTitles'> {
  /** The sections in document order. */
  readonly sections: readonly SpannedSection[];
}

/** What it takes to work out what an agent may see of the sections of a file. */
export interface AgentOutlinesDependencies {
  /** Works them out, and remembers those that were shown. */
  readonly kept: Pick<KeptOutlines, 'outlineOf' | 'give' | 'givenTo'>;
  /** Tells which files a project has. */
  readonly fileNodes: Pick<FileNodeRepository, 'findByProjectId'>;
  /** What each project sets for its documents. */
  readonly renderConfigs: Pick<ProjectRenderConfigRepository, 'findByProjectId'>;
  /** Turns that into attributes. */
  readonly renderAttributes: RenderAttributesOf;
}

/** A line no text has. A change there is refused as one whose text is gone, with all others that do not fit. */
const NOWHERE: EditAnchor = { kind: 'lines', from: 0, to: 0 };

/** Adds to each section where it ends: above the next title at its level or a higher one. */
function spanned({ sections }: KeptOutline, lineCount: number): SpannedSection[] {
  // Last title first: those below that can end one above, the nearest last. Each is at the level of the one before or a deeper one.
  const below: { readonly level: number; readonly line: number }[] = [];
  return sections.toReversed().map(({ id, level: ownLevel, shownTitle, line }) => {
    const level = Math.max(ownLevel, 0);
    while ((below.at(-1)?.level ?? 0) > level) below.pop();
    const lines = { from: line, to: (below.at(-1)?.line ?? lineCount + 1) - 1 };
    below.push({ level, line });
    return { id: id === '' ? null : id, level, title: shownTitle, lines };
  }).toReversed();
}

/**
 * Finds the places an agent names by a section.
 *
 * @param sections - The sections as the agent knows them.
 * @returns Gives for each anchor one that needs no outline; for a section there is none of, one that fits no text.
 */
export function withoutSections(sections: readonly SectionLines[]): (anchor: AgentAnchor) => EditAnchor {
  // The first one wins where two share an id, as in the rendered document.
  const byId = new Map(sections.toReversed().map(({ id, lines }) => [id, lines]));
  return (anchor) => {
    if (anchor.kind !== 'section') return anchor;
    const lines = byId.get(anchor.id);
    return lines === undefined ? NOWHERE : { kind: 'lines', ...lines };
  };
}

/** The outlines of files as far as each agent may see what they are made of. */
export class AgentOutlines {
  /** @param dependencies - The outlines of all, and what they depend on. */
  constructor(private readonly dependencies: AgentOutlinesDependencies) {}

  /**
   * Works out the sections of a file. A file it includes that the agent may not see counts as one nothing is known of.
   *
   * @param grant - The agent's access.
   * @param file - The file, which the caller has made sure the agent may use.
   * @param text - Its text.
   * @returns The outline, or "unavailable" when the texts of included files can not be read now.
   * @throws {Error} Only on a storage failure.
   */
  async outlineOf(grant: AgentGrant, file: FileNode, text: string): Promise<Result<AgentOutline, CollaborativeReadError>> {
    const { kept, fileNodes, renderConfigs, renderAttributes } = this.dependencies;
    const { projectId } = file;
    const [nodes, options] = await Promise.all([fileNodes.findByProjectId(projectId), projectRenderOptions(renderConfigs, renderAttributes, projectId)]);
    // What the preview sets decides conditions, such as `ifdef::backend-html5[]`.
    const attributes = new Map(flatGatingScope(renderGatingAttributes(RENDER_INTRINSIC_ATTRIBUTES, options)));
    const outline = await kept.outlineOf({ projectId, file, content: text, rights: grant, nodes, attributes });
    if (!outline.success) return outline;
    const { included, unread, mayMissTitles } = outline.value;
    return { success: true, value: { included, unread, mayMissTitles, sections: spanned(outline.value, text.split('\n').length) } };
  }

  /**
   * Remembers what an agent was shown, for what it does with it.
   *
   * @param grant - The agent's access when the outline was made.
   * @param file - What it is the outline of.
   * @param version - The version of its text.
   * @param sections - Its sections.
   */
  remember(grant: AgentGrant, file: FileNode, version: number, sections: readonly SectionLines[]): void {
    this.dependencies.kept.give({ grantId: grant.id, rights: grant, fileId: file.id, version }, sections);
  }

  /**
   * Finds the sections an agent was shown.
   *
   * @param grant - The agent's access.
   * @param file - What it is the outline of.
   * @param version - The version of its text the agent names.
   * @returns The sections, or null when they are not remembered any more.
   */
  shownTo(grant: AgentGrant, file: FileNode, version: number): readonly SectionLines[] | null {
    return this.dependencies.kept.givenTo({ grantId: grant.id, rights: grant, fileId: file.id, version });
  }

  /**
   * Finds the sections an agent means at a version: those it was shown, or else those there are.
   *
   * @param grant - The agent's access.
   * @param file - What it is the outline of.
   * @param at - Its text and version.
   * @returns The sections, or "unavailable".
   * @throws {Error} Only on a storage failure.
   */
  async sectionsAt(grant: AgentGrant, file: FileNode, { text, version }: { readonly text: string; readonly version: number }): Promise<Result<readonly SectionLines[], CollaborativeReadError>> {
    const shown = this.shownTo(grant, file, version);
    if (shown !== null) return { success: true, value: shown };
    const outline = await this.outlineOf(grant, file, text);
    return outline.success ? { success: true, value: outline.value.sections } : outline;
  }
}
