import { readsAsUri, resolveReference, type FilesOfReading, type ProjectSymbol, type UsesByFile } from '@asciidocollab/asciidoc-core';
import { resolveSandboxedPath } from '../asciidoc/sandbox-path';
import { BookReadings, type BookProject } from './book-readings';
import type { ProjectTexts } from './read-options';
import { ReadingStore } from './reading-store';

/**
 * What the main file of a project and all that it includes define, for the editor. It is a view of the readings of the
 * book, which say what each line is.
 */
export interface ProjectSymbolIndex extends ProjectTexts {
  /** The files the page or the PDF is made of, in the order of the document. */
  readonly files: FilesOfReading;
  /**
   * The file currently open in the editor (whose live content is overlaid). Diagnostics scope to
   * this file, which may differ from the main file when one is configured.
   * Defaults to the main file when not supplied.
   */
  readonly activeFileId: string;
  /** All that the files define, what a condition leaves out as well: file by file, and in each by the place it stands at. */
  readonly symbols: readonly ProjectSymbol[];
  /** The names of the attributes some file sets, in small letters, whatever condition stands around that. */
  readonly names: ReadonlySet<string>;
  /** Where the files set attributes, by file, under whatever condition. */
  readonly definitions: UsesByFile;
  /** What each line of the project's files is, as the main file shows it. */
  readonly book: BookReadings;
  /**
   * Reads another file of the project as a document of its own.
   *
   * @param fileId - Any file, be it part of the book or not.
   * @returns What its lines are; those of the book for the main file.
   */
  documentOf(fileId: string): BookReadings;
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

/** The project as the index is made of it. */
export interface IndexedProject extends BookProject {
  /** The main file, or the open file where none is configured. */
  readonly rootFileId: string;
  /** The open file, for what is wrong in it; the main file without it. */
  readonly activeFileId?: string;
}

/**
 * The order of what one file defines: by place, and what stands at one place by name. The readings that find it come in an
 * order that depends on what is known from before. Without a fixed one, a name that stands twice could lead to another
 * place after an edit.
 */
function inOrder({ name: one, range: at }: ProjectSymbol, { name: other, range: otherAt }: ProjectSymbol): number {
  return at.from - otherAt.from || at.to - otherAt.to || Number(one > other) - Number(one < other);
}

/**
 * Builds the index of a project from the readings of its main file.
 *
 * @param project - The files, and the attributes the project sets.
 * @param store - The readings of an index before, of which only what has changed is read again; none by default.
 * @returns The index, after a step for some thousand lines.
 */
export function* projectSymbolIndexInSteps(project: IndexedProject, store: ReadingStore = new ReadingStore()): Generator<void, ProjectSymbolIndex> {
  const { rootFileId, activeFileId = rootFileId, getContent } = project;
  const book = new BookReadings(project, rootFileId, store);
  const files = yield* book.filesInSteps();
  // A file shown in a listing is text: it defines nothing and refers to nothing.
  const read = files.files.filter((file) => !files.examples.has(file) && getContent(file) !== null);
  const definitions = yield* book.definitionsInSteps(read);
  const symbols: ProjectSymbol[] = [];
  const names = new Set<string>();
  for (const fileId of read) {
    const inFile = yield* book.symbolsInSteps(fileId);
    for (const { name, value, whole } of definitions.get(fileId) ?? []) {
      // One that unsets it says nothing of what it is.
      if (value === null) continue;
      names.add(name.toLowerCase());
      inFile.push({ kind: 'attribute', name, fileId, range: whole });
    }
    // One by one: a file can have more of them than a call takes.
    for (const symbol of inFile.toSorted(inOrder)) symbols.push(symbol);
  }
  const others = new Map([[rootFileId, book]]);
  const resolve = (kind: 'xref' | 'attributeRef', target: string): ProjectSymbol | 'unresolved' => resolveReference({ kind, target, fileId: rootFileId, range: { from: 0, to: 0 } }, symbols);
  return {
    files, activeFileId, symbols, names, definitions, book, getContent,
    documentOf: (fileId) => {
      const document = others.get(fileId) ?? new BookReadings(project, fileId);
      others.set(fileId, document);
      return document;
    },
    resolveXref: (target) => resolve('xref', target),
    resolveAttribute: (name) => resolve('attributeRef', name),
    resolveInclude: (from, target) => project.resolveInclude(from, target),
    pathOf: (fileId) => project.pathOf(fileId),
    lineOf: (fileId, offset) => (getContent(fileId) ?? '').slice(0, offset).split('\n').length,
  };
}
