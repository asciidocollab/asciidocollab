import {
  DocumentReadings,
  extractReferences,
  extractSymbols,
  flatGatingScope,
  idsOfFileInSteps,
  readIdsInSteps,
  setextTitleLevel,
  type DocumentIds,
  type FileIds,
  type ReadOptions,
} from '@asciidocollab/asciidoc-core';
import type { FileNode } from '../../entities/file-node';
import type { ProjectRepository } from '../../ports/project/project.repository';
import type { ProjectRenderConfigRepository } from '../../ports/project/project-render-config.repository';
import { isAsciiDocumentFileName } from '../../value-objects/files/asciidoc-file-name';
import { isBinaryFormatPath } from '../../value-objects/files/project-file-kind';
import type { ProjectId } from '../../value-objects/ids/project-id';
import { resolveFileContents, type LiveContentDeps, type ScannedFile } from './live-content';
import { projectInheritedScopes, type InheritedScopes, type ScannedDocument } from './project-inherited-attributes';
import { projectRenderOptions, type RenderAttributesOf } from './project-render-options';
import { applyEdits } from './rewrite-file';
import type { PlacedEdit } from './same-text-places';
import { inTurns } from './turns';

/** What no entry of a document changes in the preview. */
const LOCKED: ReadonlySet<string> = new Set(['showtitle']);

/** Finds what can be the title of a document. */
const DOCUMENT_TITLE = /^(?:[=#][ \t]|=+[ \t]*$)/m;

/** Finds the includes that have a line of their own. */
const INCLUDE = /^include::([^\s[]+)\[.*\]/gm;

/** What a file defines and refers to. */
export type NamesInFile = Pick<FileIds, 'symbols' | 'references'>;

/**
 * Finds what the files of a project define and refer to. Titles, anchors and cross references are those Asciidoctor finds
 * with any setting of the conditions, in the main document and in each file by itself.
 */
export class ProjectIds {
  private readonly scopes: InheritedScopes;
  private readonly contents: ReadonlyMap<string, string | null>;
  private readonly nextTurn = inTurns();
  private readonly followed = new Set<string>();
  private levelOffsets: ReadonlyMap<string, number> = new Map();
  private book: Promise<DocumentIds | null> | null = null;

  /**
   * @param documents - Every AsciiDoc document of the project with its text.
   * @param mainFileId - The main file, or null when none is set.
   * @param renderOptions - The attributes the project sets for its documents.
   * @param others - Its other files, each with its text if a document includes it.
   */
  constructor(
    readonly documents: readonly ScannedDocument[],
    readonly mainFileId: string | null,
    readonly renderOptions: ReadonlyMap<string, string>,
    private readonly others: readonly ScannedDocument[] = [],
  ) {
    this.scopes = projectInheritedScopes([...documents, ...others.map((other) => ({ ...other, content: null }))], mainFileId, renderOptions);
    this.contents = new Map([...documents, ...others].map(({ fileId, content }) => [fileId, content]));
  }

  /**
   * Finds what is in one file, with pauses for others on the way.
   *
   * @param fileId - One of the documents.
   * @param family - Only ids or only attributes; both without it.
   * @returns What it defines and refers to, first all attributes, then the ids.
   */
  async namesIn(fileId: string, family?: 'anchor' | 'attribute'): Promise<NamesInFile> {
    const content = this.contents.get(fileId) ?? '';
    const symbols = family === 'anchor' ? [] : extractSymbols(fileId, content);
    await this.nextTurn();
    const references = family === 'anchor' ? [] : extractReferences(fileId, content);
    await this.nextTurn();
    if (family !== 'attribute') {
      this.book ??= this.readBook();
      const book = await this.book;
      const levelOffset = this.levelOffsets.get(fileId) ?? 0;
      // Without the offset of the book such a file has another title, and so another header.
      const own = book !== null && (levelOffset < 0 || (levelOffset > 0 && DOCUMENT_TITLE.test(content))) ? await this.takeSteps(readIdsInSteps(new DocumentReadings(content, this.optionsFor(fileId, null)))) : null;
      const inBook = book && own ? { ...book, symbols: [...book.symbols, ...own.symbols], references: [...book.references, ...own.references] } : book;
      const ids = await this.takeSteps(idsOfFileInSteps(content, this.optionsFor(fileId), inBook));
      for (const symbol of ids.symbols) symbols.push(symbol);
      for (const reference of ids.references) references.push(reference);
      // An include below what only looks like a comment is followed, too.
      const known = new Set(references.map(({ range }) => range.from));
      for (const { 0: { length }, 1: target, index: from } of content.matchAll(INCLUDE)) {
        if (this.followed.has(`${fileId} ${target}`) && !known.has(from)) references.push({ kind: 'include', target, fileId, range: { from, to: from + length } });
      }
    }
    await this.nextTurn();
    return { symbols, references };
  }

  /**
   * Takes another text for a file; the others stay as they were read.
   *
   * @param fileId - Whose text it is.
   * @param content - Its text by now.
   * @returns The project with that text.
   */
  with(fileId: string, content: string): ProjectIds {
    if (this.contents.get(fileId) === content) return this;
    return new ProjectIds(this.documents.map((document) => (document.fileId === fileId ? { ...document, content } : document)), this.mainFileId, this.renderOptions, this.others);
  }

  /**
   * Makes the line below a title as long as the title is after some edits, where it would be no title any more otherwise.
   * Others have their turn on the way.
   *
   * @param fileId - Whose text the edits are for.
   * @param edits - The edits of its text.
   * @returns The same edits, but one for a title and the line below it together where that line has to change.
   */
  async withUnderlines(fileId: string, edits: readonly PlacedEdit[]): Promise<readonly PlacedEdit[]> {
    const content = this.contents.get(fileId) ?? '';
    const lines = content.split('\n');
    const longer = new Map<number, PlacedEdit>();
    const inOrder = edits.toSorted((one, other) => one.from - other.from);
    let next = 0;
    let from = 0;
    for (const [index, line] of lines.entries()) {
      const start = from;
      from += line.length + 1;
      const underline = lines[index + 1] ?? '';
      if (setextTitleLevel(line, underline) === null) continue;
      while (next < inOrder.length && inOrder[next].from < start) next++;
      const inTitle: PlacedEdit[] = [];
      for (; next < inOrder.length && inOrder[next].from < from; next++) if (inOrder[next].to < from) inTitle.push(inOrder[next]);
      const title = applyEdits(line, inTitle.map((edit) => ({ ...edit, from: edit.from - start, to: edit.to - start })));
      if (inTitle.length === 0 || setextTitleLevel(title, underline) !== null) continue;
      const place = { from: start, to: from + underline.length };
      longer.set(index + 1, { ...place, insert: `${title}\n${underline[0].repeat(title.trimEnd().length)}`, place });
    }
    if (longer.size === 0) return edits;
    const { readings } = await this.takeSteps(new DocumentReadings(content, this.optionsFor(fileId)).ownInSteps(fileId));
    const titles = readings.flatMap(({ headings }) => headings.flatMap(({ heading }) => (heading.isUnderlined ? (longer.get(heading.place.line) ?? []) : [])));
    const places = titles.map(({ place }) => place).toSorted((one, other) => one.from - other.from);
    const replaced = new Set<PlacedEdit>();
    let last = -1;
    for (const edit of inOrder) {
      // Of those that start before it, the last one reaches the farthest.
      while (last + 1 < places.length && places[last + 1].from <= edit.from) last++;
      if (last >= 0 && edit.to <= places[last].to) replaced.add(edit);
    }
    return [...titles, ...edits.filter((edit) => !replaced.has(edit))];
  }

  private async readBook(): Promise<DocumentIds | null> {
    const content = this.contents.get(this.mainFileId ?? '') ?? null;
    if (this.mainFileId === null || content === null) return null;
    const readings = new DocumentReadings(content, this.optionsFor(this.mainFileId));
    const ids = await this.takeSteps(readIdsInSteps(readings));
    this.levelOffsets = readings.read(new Map(), true).levelOffsets;
    return ids;
  }

  /** Does some work with a look between two of its steps at whether others should have their turn. */
  private async takeSteps<Result>(steps: Generator<unknown, Result>): Promise<Result> {
    for (;;) {
      const step = steps.next();
      if (step.done === true) return step.value;
      await this.nextTurn();
    }
  }

  /** What a file is read with alone, as the preview shows it: with what is in effect where the main document includes it, but for another level offset. */
  private optionsFor(fileId: string, levelOffset: number | null = this.levelOffsets.get(fileId) ?? null): ReadOptions {
    const { attributes, unsets, includesOf } = this.scopes;
    const { seedAttributes, resolveInclude } = includesOf(fileId);
    const unset = unsets.get(fileId);
    return {
      file: fileId,
      attributes: new Map([
        ...flatGatingScope(new Map([...[...(seedAttributes ?? [])].filter(([name]) => unset?.has(name) !== true), ...(attributes.get(fileId) ?? [])])),
        ...(levelOffset === null ? [] : [['leveloffset', String(levelOffset)] as const]),
        ['embedded', ''],
        ['showtitle', ''],
      ]),
      locked: LOCKED,
      ...(unset !== undefined && { unset }),
      resolveInclude: (target, from, open) => {
        this.followed.add(`${from} ${target}`);
        const file = resolveInclude(from, target);
        // No file is included within itself.
        if (file === null || open.has(file)) return 'missing';
        const content = this.contents.get(file) ?? null;
        return content === null ? 'unavailable' : { file, content };
      },
    };
  }
}

/** Where the files of a project and its settings are. Without the repositories it has no main file and no options. */
export interface ProjectScanDeps extends LiveContentDeps {
  /** Knows the main file. */
  projectRepo?: Pick<ProjectRepository, 'findById'>;
  /** Has what the project sets for its documents. */
  renderConfigRepo?: Pick<ProjectRenderConfigRepository, 'findByProjectId'>;
  /** Turns that into attributes. */
  renderAttributes?: RenderAttributesOf;
}

/**
 * Reads all AsciiDoc documents of a project as they are now.
 *
 * @param deps - Where the texts and the settings are.
 * @param projectId - Whose documents to read.
 * @param nodes - All its files and folders.
 * @param previousPaths - Where files were for which the texts name them, by where they are now.
 * @returns Those that have a text, in the same order, and what finds the names in them.
 */
export async function scanProject(deps: ProjectScanDeps, projectId: ProjectId, nodes: readonly FileNode[], previousPaths: ReadonlyMap<string, string> = new Map()): Promise<{ scanned: ScannedFile[]; projectIds: ProjectIds }> {
  const documentOf = ({ id, path: { value } }: FileNode, content: string | null): ScannedDocument => {
    const path = value.replace(/^\/+/, '');
    return { fileId: id.value, path: previousPaths.get(path) ?? path, content };
  };
  const files = Map.groupBy(nodes.filter(({ type }) => type.value === 'file'), ({ name }) => (isAsciiDocumentFileName(name) ? 'documents' : 'others'));
  const scanned = await resolveFileContents(deps, projectId, files.get('documents') ?? []);
  // Where the target has an attribute, its last part mostly has none.
  const included = new Set(
    scanned.flatMap(({ content }) => content.split('\n').filter((line) => line.startsWith('include::')).map((line) => line.slice(9).split('[', 1)[0].split('/').at(-1))),
  );
  const others = files.get('others') ?? [];
  const read = await resolveFileContents(deps, projectId, others.filter(({ name }) => included.has(name) && !isBinaryFormatPath(name)));
  const texts = new Map(read.map(({ node, content }) => [node, content]));
  const project = await deps.projectRepo?.findById(projectId);
  const projectIds = new ProjectIds(
    scanned.map(({ node, content }) => documentOf(node, content)),
    project?.mainFileNodeId?.value ?? null,
    await projectRenderOptions(deps.renderConfigRepo, deps.renderAttributes, projectId),
    others.map((node) => documentOf(node, texts.get(node) ?? null)),
  );
  return { scanned, projectIds };
}
