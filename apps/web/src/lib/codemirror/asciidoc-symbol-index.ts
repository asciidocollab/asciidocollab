import {
  buildIncludeGraphWithInheritance,
  renderGatingAttributes,
  extractSymbols,
  extractReferences,
  extractOwnAttributes,
  resolveReference,
  resolveRenderedAttributeScopesAt,
  resolveRenderedPositionsAt,
  readsAsUri,
  conditionalAttributePositions,
  IncludedPartsCache,
  withoutSkippedBlocks,
  type DocumentStartAttributes,
  type IncludeGraphResult,
} from '@asciidocollab/asciidoc-core';
import { resolveSandboxedPath } from '../asciidoc/sandbox-path';
import { RENDER_INTRINSIC_ATTRIBUTES } from '../asciidoc/render-intrinsics';
import { withRenderGating } from '../asciidoc/region-scope';
import { inOneGo } from '../steps';
import { BookReadings } from './book-readings';
import { ReadingStore } from './reading-store';
import type { DocumentTree, ProjectSymbol, Reference } from '@asciidocollab/shared';

// A single shared empty map for files that inherit nothing (the common single-file / root case).
// Returning a MODULE-level constant — rather than a fresh `new Map()` per index build — keeps
// `inheritedAttributes(fileId)` identity-stable across rebuilds, so downstream `useMemo`/refresh
// effects keyed on it (the rename seed, and any future consumer) don't churn every ~250ms rebuild.
const EMPTY_INHERITED_ATTRIBUTES: ReadonlyMap<string, string> = new Map();

/** What the files around one have unset when none of them unsets anything. */
const NO_NAMES: ReadonlySet<string> = new Set();

/**
 * Client projection over the shared `asciidoc-model`. This is a
 * read-only cache derived from the shared extraction + include-graph rules — NOT
 * a second parser (architecture-migration-plan). It aggregates symbols/references
 * across the include tree rooted at the configured main file (or the open file
 * when none) and resolves cross-file references. Include/image path
 * resolution goes through the shared `resolveSandboxedPath` (Constitution IX).
 */

/** Aggregated, resolvable view of the AsciiDoc symbols/references across a project. */
export interface ProjectSymbolIndex {
  /** The include graph rooted at the index root. */
  tree: DocumentTree;
  /**
   * The file currently open in the editor (whose live content is overlaid). Diagnostics scope to
   * this file, which may differ from the include-graph root when a separate main file is configured.
   * Defaults to the root when not supplied.
   */
  activeFileId: string;
  /** All symbols defined across the tree. */
  symbols: ProjectSymbol[];
  /** All references found across the tree. */
  references: Reference[];
  /**
   * Attribute name (lowercase) → value across the entire tree (document order, last definition
   * wins). A project-wide view used for listing/completion; for resolving a SPECIFIC file's macro
   * targets prefer {@link ProjectSymbolIndex.effectiveAttributes}, which honours include scoping.
   */
  attributes: ReadonlyMap<string, string>;
  /**
   * The attributes a file inherits from the files that include it (its ancestors along the
   * include path from the root), capturing each ancestor's definitions that precede the include
   * directive leading to this file. Empty for the root and for files unreachable from it.
   *
   * @param fileId - Identifier of the file whose inherited attributes are wanted.
   * @returns The inherited attribute map (lowercase name → value); empty when none.
   */
  inheritedAttributes(fileId: string): ReadonlyMap<string, string>;
  /**
   * The effective attributes in scope for a file: the attributes it {@link inheritedAttributes
   * inherits} from its parents merged with its own definitions (the file's own win). This is the
   * map to use when substituting `{attr}` / `:imagesdir:` in that file's own include/image targets.
   *
   * @param fileId - Identifier of the file whose effective attributes are wanted.
   * @param renderer - The attributes a renderer sets itself, when the map is for that renderer to start
   *   the file with. A name the file sets only in a conditional on one line is then left out.
   * @returns The effective attribute map (lowercase name → value).
   */
  effectiveAttributes(fileId: string, renderer?: ReadonlyMap<string, string>): ReadonlyMap<string, string>;
  /**
   * The attributes Asciidoctor renders each position of a file with: the project's render options,
   * then what the includers set above the file's include point, then the file's own lines above the
   * position and the files those lines include. This is the scope an `image::` target resolves
   * against, so the editor finds the file the preview shows. A file included from several places takes the include point the walk from the
   * main file reaches first, the first place the preview shows it.
   *
   * @param fileId - Identifier of the file the positions belong to.
   * @param positions - Character offsets into the file.
   * @param content - The text the offsets index, when it is newer than the indexed copy (the open
   *   editor's document); defaults to the indexed content.
   * @param intrinsics - The attributes the renderer sets itself, which decide `ifdef::backend-…[]`
   *   regions; defaults to the HTML preview's.
   * @returns One attribute map (lowercase name → value) per position, in the order of `positions`.
   */
  attributeScopesAt(
    fileId: string,
    positions: readonly number[],
    content?: string,
    intrinsics?: ReadonlyMap<string, string>,
  ): Array<ReadonlyMap<string, string>>;
  /**
   * Resolve an xref target to its defining symbol.
   *
   * @param target - The xref target id.
   * @returns The defining symbol, or `'unresolved'`.
   */
  resolveXref(target: string): ProjectSymbol | 'unresolved';
  /**
   * Resolve an attribute reference to its definition.
   *
   * @param name - The attribute name.
   * @returns The defining symbol, or `'unresolved'`.
   */
  resolveAttribute(name: string): ProjectSymbol | 'unresolved';
  /**
   * The files a document only shows as they are, in a listing, literal or passthrough block.
   *
   * @param renderRootId - The document rendered, which may be another than the index root.
   * @param intrinsics - The attributes the renderer sets itself, which decide the includes it opens.
   * @returns The paths of the files the index root or that document shows, less those that are part of that document.
   */
  verbatimPaths(renderRootId: string, intrinsics: ReadonlyMap<string, string>): string[];
  /**
   * The attributes in effect at the top of a file for the HTML preview: the renderer's attributes and
   * the project's render options, less those its includers unset above its include, with what it
   * inherits over them. The editor decides the file's conditional regions from it in document order.
   *
   * @param fileId - The file whose top to describe.
   * @returns The attributes (lowercase name → value), for conditional regions only.
   */
  regionStart(fileId: string): ReadonlyMap<string, string>;
  /**
   * The attributes the files around one unset above its include. Those every document starts with are missing in it then,
   * such as the caption of figures.
   *
   * @param fileId - The file whose top to describe.
   * @returns Their names, in small letters.
   */
  unsetAbove(fileId: string): ReadonlySet<string>;
  /**
   * The level offset in effect at the top of an included file.
   *
   * @param fileId - Identifier of the file whose inherited offset is wanted.
   * @returns The offset, or null where the level of the project holds: in the main file, and in one that is not included.
   */
  inheritedOffset(fileId: string): number | null;
  /** What each line of the project's files is, as the main file shows it. */
  readonly book: BookReadings;
  /**
   * The project-relative path of a file in the tree (for cross-file go-to-definition).
   *
   * @param fileId - The file id to resolve.
   * @returns The project-relative path, or null when unknown.
   */
  pathOf(fileId: string): string | null;
  /**
   * The 1-based line number for a character offset within a file (reveal location).
   *
   * @param fileId - The file the offset belongs to.
   * @param offset - The character offset into that file's content.
   * @returns The 1-based line number; 1 when the file's content is unavailable.
   */
  lineOf(fileId: string, offset: number): number;
  /**
   * Returns the content of a file by ID, or null when unavailable.
   * Used by heading-level computation to trace include-induced leveloffset changes.
   *
   * @param fileId - The file whose content to retrieve.
   * @returns The file's text content, or null when unavailable.
   */
  getContent(fileId: string): string | null;
  /**
   * Resolves an include target relative to `fromFileId` to a file ID, or null.
   * Used by heading-level computation to follow include chains.
   *
   * @param fromFileId - The file from which the include target is resolved.
   * @param target - The include target path (relative to `fromFileId`).
   * @returns The resolved file ID, or null when the target cannot be resolved.
   */
  resolveInclude(fromFileId: string, target: string): string | null;
}

/**
 * Build an include-target resolver from a project-relative path map. A target is
 * resolved relative to the referencing file's path, sandboxed (Constitution IX),
 * then looked up by path; out-of-sandbox or unknown targets resolve to null.
 *
 * @param pathOf - Maps a file id to its project-relative path.
 * @param idOfPath - Maps a project-relative path back to a file id.
 * @returns An `(fromFileId, target) => fileId | null` resolver.
 */
export function makeIncludeResolver(
  pathOf: (fileId: string) => string | null,
  idOfPath: (path: string) => string | null,
): (fromFileId: string, target: string) => string | null {
  return (fromFileId, target) => {
    const fromPath = pathOf(fromFileId);
    if (fromPath === null) return null;
    // Asciidoctor includes no file for a target it reads as a URL (`ch:one.adoc`).
    if (readsAsUri(target)) return null;
    const resolved = resolveSandboxedPath(fromPath, target);
    return resolved.ok ? idOfPath(resolved.path) : null;
  };
}

/** What the entries and directives of one file give, whatever stands in the other files. */
interface FileParts {
  /** The text and what is in effect above it. */
  readonly key: string;
  readonly symbols: readonly ProjectSymbol[];
  readonly references: readonly Reference[];
  readonly attributes: ReadonlyMap<string, string>;
}

/** What is kept from one index to the next, so that only what has changed is looked at again. */
export class KnownFiles {
  /** The readings of the book. */
  readonly readings = new ReadingStore();
  /** By file. */
  readonly parts = new Map<string, FileParts>();
}

/** All that decides what a file gives, as one text. */
const keyOf = (content: string, ...around: readonly (Iterable<unknown> | undefined)[]): string => JSON.stringify([content, ...around.map((names) => [...(names ?? [])])]);

/**
 * Build the project symbol index by walking the include graph from `rootFileId`.
 *
 * @param rootFileId - The main file (or open file when none configured).
 * @param getContent - Returns a file's (live or persisted) content, or null.
 * @param resolveInclude - Resolves an include target to a file id, or null.
 * @param activeFileId - The open file diagnostics should scope to; defaults to the root.
 * @param pathOf - Maps a file id to its project-relative path (for cross-file nav); defaults to none.
 * @param projectAttributes - Returns the project's render options as attribute values (lowercase
 *   name → value, without the `@` soft-default marker), read each time a scope is asked for so a
 *   changed setting applies without a rebuild; defaults to none.
 * @param known - What was kept of the index before; defaults to nothing.
 * @returns The aggregated, resolvable {@link ProjectSymbolIndex}, after a step for each file.
 */
export function* projectSymbolIndexInSteps(
  rootFileId: string,
  getContent: (fileId: string) => string | null,
  resolveInclude: (fromFileId: string, target: string) => string | null,
  activeFileId: string = rootFileId,
  pathOf: (fileId: string) => string | null = () => null,
  projectAttributes: () => ReadonlyMap<string, string> = () => EMPTY_INHERITED_ATTRIBUTES,
  known: KnownFiles = new KnownFiles(),
): Generator<void, ProjectSymbolIndex> {
  // Seed the render intrinsics so the include-graph walk gates conditional includes exactly as the
  // preview assembler does (e.g. an `ifdef::backend-html5[]` include is active) — keeping the symbol
  // index's nodes/edges and inherited attributes consistent with what is actually rendered (#4).
  // The project's render options decide regions too (an `ifeval` on a project `doctype`), as they do in
  // the render: the HTML graph is walked with the options this index was built with.
  const buildOptions = projectAttributes();
  const htmlGraph = buildIncludeGraphWithInheritance(
    rootFileId, getContent, resolveInclude, renderGatingAttributes(RENDER_INTRINSIC_ATTRIBUTES, buildOptions),
  );
  yield;
  const { tree, inheritedAttributes } = htmlGraph;
  // The scopes images resolve against decide each conditional region as the render does: with the
  // renderer's own attributes (the PDF engine takes other `ifdef::backend-…[]` branches) and the
  // project's render options over them (an `ifeval` on `{doctype}`). Walked on first use and kept for
  // this index instance until the options change.
  const graphs = new Map<ReadonlyMap<string, string>, { options: ReadonlyMap<string, string>; graph: IncludeGraphResult }>([
    [RENDER_INTRINSIC_ATTRIBUTES, { options: buildOptions, graph: htmlGraph }],
  ]);
  const graphFor = (intrinsics: ReadonlyMap<string, string>, options: ReadonlyMap<string, string>): IncludeGraphResult => {
    const known = graphs.get(intrinsics);
    if (known !== undefined && known.options === options) return known.graph;
    const graph = buildIncludeGraphWithInheritance(rootFileId, getContent, resolveInclude, renderGatingAttributes(intrinsics, options));
    graphs.set(intrinsics, { options, graph });
    return graph;
  };

  const regionStart = (fileId: string): ReadonlyMap<string, string> => {
    const options = projectAttributes();
    const graph = graphFor(RENDER_INTRINSIC_ATTRIBUTES, options);
    return withRenderGating(
      graph.inheritedAttributes.get(fileId) ?? new Map(),
      renderGatingAttributes(RENDER_INTRINSIC_ATTRIBUTES, options),
      graph.inheritedUnsets.get(fileId),
    );
  };

  const unsetAbove = (fileId: string): ReadonlySet<string> => graphFor(RENDER_INTRINSIC_ATTRIBUTES, projectAttributes()).inheritedUnsets.get(fileId) ?? NO_NAMES;

  // The parsed parts of the files includes take, shared by every scope this index answers (each
  // preview render, completion and link click asks): an included chapter is parsed once per index
  // instance, not once per question. It lives as long as the content it read.
  const parsedParts = new IncludedPartsCache();
  const documentStart = (fileId: string, intrinsics: ReadonlyMap<string, string>): DocumentStartAttributes => {
    const options = projectAttributes();
    const graph = graphFor(intrinsics, options);
    return {
      projectDefaults: options,
      inherited: graph.inheritedAttributes.get(fileId),
      inheritedUnsets: graph.inheritedUnsets.get(fileId),
      includes: { fileId, readContent: getContent, resolveInclude, seedAttributes: renderGatingAttributes(intrinsics, options), parsedParts },
    };
  };

  // A file's OWN net attributes, as a render ends up with them where the file sets one in a conditional on
  // one line. A render keeps the values it starts with and reads such a line itself, so a map for one to
  // start from (`renderer`) leaves out a name only such lines set.
  const ownAttributes = (fileId: string, content: string, renderer?: ReadonlyMap<string, string>): ReadonlyMap<string, string> => {
    const start = documentStart(fileId, renderer ?? RENDER_INTRINSIC_ATTRIBUTES);
    const plain = extractOwnAttributes(content, null, start);
    const names = [...conditionalAttributePositions(content, start)].filter(([name]) => renderer === undefined || plain.has(name));
    if (names.length === 0) return plain;
    const own = new Map(plain);
    const scopes = resolveRenderedPositionsAt(content, names.flatMap(([, positions]) => positions), start);
    for (const [name, positions] of names) {
      const last = scopes.splice(0, positions.length).findLast(({ rendered }) => rendered);
      const value = last?.scope.get(name);
      if (value !== undefined) own.set(name, value);
      else if (last !== undefined) own.delete(name);
    }
    return own;
  };

  // The offset the render has where it reaches the first block of a file for the first time.
  const inheritedOffset = (fileId: string): number | null => (fileId === rootFileId ? null : (book.indexed.read(new Map(), true).levelOffsets.get(fileId) ?? null));
  const book = new BookReadings({ getContent, resolveInclude, regionStart, unsetAbove, inheritedOffset, pathOf }, rootFileId, known.readings);
  yield* book.indexed.readInSteps(new Map(), true);

  const symbols: ProjectSymbol[] = [];
  const references: Reference[] = [];
  const attributes = new Map<string, string>();
  const verbatimNodes = new Set(tree.verbatimNodes);
  const partsOf = (fileId: string, content: string): FileParts => {
    // The attributes an included file sets reach the lines below it, so one with includes is looked at each time.
    const key = content.includes('include::') ? '' : keyOf(content, inheritedAttributes.get(fileId), htmlGraph.inheritedUnsets.get(fileId), buildOptions);
    const before = known.parts.get(fileId);
    if (key !== '' && before?.key === key) return before;
    const text = withoutSkippedBlocks(content, documentStart(fileId, RENDER_INTRINSIC_ATTRIBUTES));
    return {
      key,
      symbols: extractSymbols(fileId, text),
      references: extractReferences(fileId, text),
      // `:name:` entries and inline `{set:}` assignments alike.
      attributes: ownAttributes(fileId, content),
    };
  };
  for (const fileId of tree.nodes) {
    const content = getContent(fileId);
    // A file shown in a listing is text: it defines nothing and refers to nothing.
    if (content === null || verbatimNodes.has(fileId)) continue;
    const parts = partsOf(fileId, content);
    known.parts.set(fileId, parts);
    for (const found of [yield* book.symbolsInSteps(fileId), parts.symbols]) for (const symbol of found) symbols.push(symbol);
    for (const reference of parts.references) references.push(reference);
    // Later files in tree-node order win for the project-wide view.
    for (const [name, value] of parts.attributes) attributes.set(name, value);
    yield;
  }

  const inheritedAttributesOf = (fileId: string): ReadonlyMap<string, string> =>
    inheritedAttributes.get(fileId) ?? EMPTY_INHERITED_ATTRIBUTES;

  return {
    tree,
    activeFileId,
    symbols,
    references,
    attributes,
    inheritedAttributes: inheritedAttributesOf,
    effectiveAttributes: (fileId, renderer) => {
      const effective = new Map(inheritedAttributesOf(fileId));
      const content = getContent(fileId);
      if (content === null) return effective;
      // Apply the file's OWN definitions on top of what it inherits (own wins): `:name:` entries AND
      // inline `{set:}` assignments, via the same document-order model the inheritance walk
      // uses — so an own `{set:basedir:...}` folds to its value just like a `:name:` entry.
      for (const [name, value] of ownAttributes(fileId, content, renderer)) effective.set(name, value);
      return effective;
    },
    attributeScopesAt: (fileId, positions, content, intrinsics = RENDER_INTRINSIC_ATTRIBUTES) =>
      resolveRenderedAttributeScopesAt(content ?? getContent(fileId) ?? '', positions, documentStart(fileId, intrinsics)),
    verbatimPaths: (renderRootId, intrinsics) => {
      const options = projectAttributes();
      const { tree: rendered } = renderRootId === rootFileId
        ? graphFor(intrinsics, options)
        : buildIncludeGraphWithInheritance(renderRootId, getContent, resolveInclude, renderGatingAttributes(intrinsics, options));
      const renderedVerbatim = new Set(rendered.verbatimNodes);
      const inDocument = new Set(rendered.nodes.filter((fileId) => !renderedVerbatim.has(fileId)));
      // A listing under `ifdef::backend-html5[]` had its files loaded too, for the HTML preview.
      return [...new Set([...tree.verbatimNodes, ...rendered.verbatimNodes])]
        .filter((fileId) => !inDocument.has(fileId))
        .flatMap((fileId) => pathOf(fileId) ?? []);
    },
    regionStart,
    unsetAbove,
    resolveXref: (target) =>
      resolveReference({ kind: 'xref', target, fileId: rootFileId, range: { from: 0, to: 0 } }, symbols),
    resolveAttribute: (name) =>
      resolveReference({ kind: 'attributeRef', target: name, fileId: rootFileId, range: { from: 0, to: 0 } }, symbols),
    inheritedOffset,
    book,
    pathOf,
    lineOf: (fileId, offset) => {
      const content = getContent(fileId);
      if (content === null) return 1;
      let line = 1;
      for (let index = 0; index < offset && index < content.length; index += 1) {
        if (content[index] === '\n') line += 1;
      }
      return line;
    },
    getContent: (fileId) => getContent(fileId),
    resolveInclude: (fromFileId, target) => resolveInclude(fromFileId, target),
  };
}

/**
 * Builds the index of {@link projectSymbolIndexInSteps} without a pause.
 *
 * @param project - The main file, how its texts and includes are found, and what else that one takes.
 * @returns All that the project defines and refers to.
 */
export const buildProjectSymbolIndex = (...project: Parameters<typeof projectSymbolIndexInSteps>): ProjectSymbolIndex => inOneGo(projectSymbolIndexInSteps(...project));
