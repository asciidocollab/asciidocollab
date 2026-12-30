/**
 * What our own readers make of a document, measured as `asciidoctor-answers.mjs` measures Asciidoctor. Everything is
 * imported by name of package or alias, so that `run.mjs` can also build this file as it is in an older revision.
 */

import * as core from '@asciidocollab/asciidoc-core';
import { computeDiagnostics } from '@/lib/codemirror/asciidoc-diagnostics';
import { buildProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import { CHAPTER, ENTRY_NAMES, WORD, type ComparisonDocument, type DocumentKind } from './documents';
import { MARKED_IMAGE, REFERENCE_MARK } from './marked-references';
import { answerFaults, chapterFaults, MAIN, optionsFor, unsureFaults, wrongPlaces } from './reader-checks';

/** What a reader found, each a list that is compared as a whole. */
export interface Reading extends Partial<TextReading>, Partial<StructureReading> {
  /** The attributes the document has set where it ends. */
  readonly entries: readonly string[];
  /** The same as `NAME=VALUE`, or null for a reader that is asked for the names alone. */
  readonly values: readonly string[] | null;
  /** The kinds of the blocks that are never closed, in order, where the render reads them; null where a reader is asked for those of all files. */
  readonly unclosed: readonly string[] | null;
  /**
   * The same with those of included files, or null for a reader of one file. Asciidoctor often names the wrong file for a
   * fence next to an include, so that only all of them together can be compared.
   */
  readonly unclosedInAnyFile: readonly string[] | null;
}

/** The titles, and what links lead to and come from. */
interface TextReading {
  /** `LEVEL TITLE` of every section below a part, in order. */
  readonly headings: readonly string[];
  /** The titles of the document and of its parts, in order. */
  readonly parts: readonly string[];
  /** `LEVEL TITLE` of those that belong to no section, in order. */
  readonly discrete: readonly string[];
  /** The ids that are on the page, so that a link can lead there: a page break and the content of a pass block have none. */
  readonly anchors: readonly string[];
  readonly references: readonly string[];
}

/** What only the block reader is asked, of lines, words and places. */
interface StructureReading {
  /** `LEVEL TITLE` of the titles in the AsciiDoc cells of tables, each once. */
  readonly nested: readonly string[];
  /** The kinds of the lines the words stand on, by word. */
  readonly words: Readonly<Record<string, string>>;
  /** The numbers of the lines of the main file that conditions leave out, without those of directives. */
  readonly skipped: readonly number[];
  readonly includes: readonly IncludeRead[];
  /** By the number of its mark, what stands for a reference each time it is read, and whether the render shows the text around it. */
  readonly replaced: Readonly<Record<string, ReadonlyArray<{ readonly value: string | null; readonly isShown: boolean }>>>;
  /** By the number in its name, where the page looks for an image. */
  readonly images: Readonly<Record<string, string>>;
  /** The attribute entries in the order they are read, as `NAME=VALUE` or `NAME!`, without those of level offsets. */
  readonly stored: readonly string[];
  /** What it says stands at a place where it does not. */
  readonly places: readonly string[];
  /** What is wrong with its ways to read a part of the document. */
  readonly faults: readonly string[];
}

/** An include directive. */
interface IncludeRead {
  /** The file it stands in, null for the main one. */
  readonly from: string | null;
  /** Null where Asciidoctor counts wrongly. */
  readonly line: number | null;
  readonly target: string;
  /** The file that was read, or null. */
  readonly file: string | null;
}

export type Measure = keyof Reading;

export const MEASURES: readonly Measure[] = ['headings', 'parts', 'discrete', 'anchors', 'references', 'entries', 'values', 'unclosed', 'unclosedInAnyFile', 'nested', 'words', 'skipped', 'includes', 'stored', 'replaced', 'images', 'places', 'faults'];

/**
 * What is compared in documents of a kind. The marks in those of values stand in the way of other measures.
 *
 * @param kind - A kind of invented documents, or `files` for those of the repository.
 * @returns The measures.
 */
export function measuresOf(kind: DocumentKind | 'files'): readonly Measure[] {
  if (kind === 'files') return ['headings', 'parts', 'discrete', 'unclosed', 'unclosedInAnyFile'];
  return kind === 'values' ? ['replaced', 'images', 'places', 'faults'] : MEASURES;
}

const sorted = (names: Iterable<string>): string[] => [...new Set(names)].toSorted();

const isMeasuredAnchor = (id: string): boolean => /^a[\dZ]+$/.test(id);

const FENCE_CONTEXTS: Readonly<Record<string, string>> = {
  '-': 'listing', '.': 'literal', '=': 'example', '*': 'sidebar', _: 'quote', '+': 'pass', '/': 'comment', '`': 'listing', '~': 'open',
};

/** What Asciidoctor calls the block a fence opens. */
function fenceContext(fence: string): string {
  return fence === '--' ? 'open' : (FENCE_CONTEXTS[fence[0] ?? ''] ?? 'table');
}

/** Titles of included files, which the readers of one file do not see, so that they are not measured. */
const INCLUDED_TITLE = /^Child/;

const lineNumber = (text: string, position: number): number => text.slice(0, position).split(/\r\n|\n|\r/).length;

/**
 * Reads a document with the scanners some features of the application ask today: those of attribute entries, and the
 * warnings of blocks that are never closed.
 *
 * @param document - The document.
 * @returns What they find.
 */
export function readWithScanners(document: ComparisonDocument): Reading {
  const { text, files } = document;
  const inherited = new Map(Object.entries(document.attributes));
  const resolveInclude = (_from: string, target: string): string | null => (files[target] === undefined ? null : target);
  const readContent = (file: string): string | null => (file === MAIN ? text : (files[file] ?? null));
  const start = { inherited, includes: { fileId: MAIN, readContent, resolveInclude, seedAttributes: core.RENDER_INTRINSIC_ATTRIBUTES } };
  const isPlain = inherited.size === 0 && Object.keys(files).length === 0 && !/^(?:if|endif)/m.test(text);
  const linesRead = readMain(document).lines.get(MAIN);
  const index = buildProjectSymbolIndex({ rootFileId: MAIN, getContent: readContent, resolveInclude, pathOf: (fileId) => fileId, renderOptions: inherited });
  const entries = core.extractOwnAttributes(text, null, isPlain ? undefined : start);
  return {
    entries: sorted([...entries.keys()].filter((name) => ENTRY_NAMES.includes(name))),
    values: null,
    unclosed: computeDiagnostics(index, MAIN, text)
      .filter((found) => found.code === 'unterminated-block' && linesRead?.[lineNumber(text, found.range.from) - 1] !== 'skipped')
      .map((found) => fenceContext(text.slice(found.range.from, found.range.to))),
    unclosedInAnyFile: null,
  };
}

/** Stands for a passthrough that is taken out, as in Asciidoctor: the marks around it still see a character. */
const TAKEN = '\u{96}';

/**
 * What a passthrough of two or three marks, or a `pass:[]` that asks for no step, leaves of a text. That of a macro which
 * asks for some stays, but a plus in it closes nothing outside.
 */
const withoutMarked = (whole: string): string =>
  whole.replaceAll(/(\+\+\+?|\$\$)[^]*?\1|pass:[a-z,-]*\[(?:\]|[^]*?[^\\]\])/g, (found) => (/^pass:[^[]/.test(found) ? found.replaceAll('+', TAKEN) : TAKEN));

/** A text as the render searches it for references, without what a passthrough keeps from being markup. */
function inlineText(text: core.MarkupText, isCompatible: boolean): string {
  const whole = text.lines.map((line) => line.text).join('\n');
  // One or two pluses are no passthrough in the compatibility mode.
  return isCompatible ? whole.replaceAll(/(\+\+\+|\$\$)[^]*?\1|pass:\[(?:\]|[^]*?[^\\]\])/g, '') : withoutMarked(whole).replaceAll(/(?<=^|[^\p{L}\p{N}_;:\\])\+(?!\s)[^]+?(?<!\s)\+(?![\p{L}\p{N}_])/gmu, '');
}

/** Reads a document with the block reader, as the render reads it. */
const readMain = (document: ComparisonDocument): core.DocumentStructure => core.readStructure(document.text, optionsFor(document));

/** A line that is a directive of a condition, which leaves nothing out by itself. */
const CONDITION = /^\u{FEFF}?(?:ifn?def|ifeval|endif)::.*\]\s*$/u;

/** The kinds of the lines words stand on, for the words a document has only once. */
function kindsOfWords(document: ComparisonDocument, structure: core.DocumentStructure): Record<string, string> {
  const kinds: Record<string, string> = {};
  const twice = new Set<string>();
  const pattern = new RegExp(WORD, 'g');
  for (const [file, text] of [[MAIN, document.text], [CHAPTER, document.files[CHAPTER] ?? '']] as const) {
    for (const [index, line] of text.split(/\r\n|\n|\r/).entries()) {
      for (const [word] of line.matchAll(pattern)) {
        if (word in kinds) twice.add(word);
        kinds[word] = structure.lines.get(file)?.[index] ?? 'none';
      }
    }
  }
  return Object.fromEntries(Object.entries(kinds).filter(([word]) => !twice.has(word)));
}

/** The number of the mark in front of a place. */
const markBefore = (text: string, { from }: core.Place): string | undefined => REFERENCE_MARK.exec(text.slice(Math.max(0, from - 12), from))?.[1];

/** The target of an image in a line. */
const IMAGE_TARGET = /(?<=image:)[^:\s[]+(?=\[)/g;

/** What stands above a place in a passthrough. */
const IN_PASSED = /pass:[a-z,]*\[(?:[^\]\\]|\\.)*$/;

/** What stands for each marked reference, and where each marked image is looked for. */
function valuesOf({ text, files }: ComparisonDocument, { events, markup }: core.DocumentStructure): Pick<StructureReading, 'replaced' | 'images'> {
  const replaced: Record<string, Array<{ value: string | null; isShown: boolean }>> = {};
  const images: Record<string, string> = {};
  const textIn = (file: string): string => (file === MAIN ? text : files[file] ?? '');
  // The texts first: what the second copy of a cell has instead of the first stands among the events.
  const uses = [...markup, ...events.flatMap((event) => (event.type === 'use' ? [event] : []))].flatMap((found) => (found.uses ?? []).map((use) => ({ ...use, isShown: ('isShown' in found ? found.isShown : found.isRead) && use.isLeftOut !== true })));
  for (const { kind, place, value = null, isShown } of uses) {
    const mark = kind === 'reference' ? markBefore(textIn(place.file), place) : undefined;
    if (mark !== undefined) (replaced[mark] ??= []).push({ value, isShown });
  }
  const addImage = (target: string, place: core.Place, { html }: core.ImageFolders): void => {
    const mark = MARKED_IMAGE.exec(target)?.[1];
    if (mark === undefined) return;
    const valueAt = (at: number): string | null | undefined => uses.find(({ kind, place: { file, from } }) => kind === 'reference' && file === place.file && from === place.from + at)?.value;
    images[mark] ??= (html === '' ? '' : `${html}/`) + target.replaceAll(/\{[\w-]+\}/g, (reference, at: number) => valueAt(at) ?? reference);
  };
  for (const { lines, folders, foldersInPassed = folders } of markup) {
    if (folders === undefined || foldersInPassed === undefined) continue;
    for (const line of lines) for (const { index, 0: target } of line.text.matchAll(IMAGE_TARGET)) addImage(target, core.placeIn(line, index, index + target.length), IN_PASSED.test(line.text.slice(0, index)) ? foldersInPassed : folders);
  }
  for (const event of events) {
    if (event.type === 'image') addImage(event.target, event.targetPlace, event.folders);
    // An entry can have an image in its value, on any of its lines.
    if (event.type !== 'use' || event.folders === undefined) continue;
    const { place: { file, line, from: start }, end: { to } } = event;
    for (const { index, 0: target } of textIn(file).slice(start, to).matchAll(IMAGE_TARGET)) addImage(target, { file, line, from: start + index, to: start + index + target.length }, event.folders);
  }
  return { replaced, images };
}

/** Measures what only the block reader is asked. */
function structureOf(document: ComparisonDocument, structure: core.DocumentStructure): StructureReading {
  const lines = document.text.split(/\r\n|\n|\r/);
  return {
    nested: sorted(structure.events.flatMap((event) => (event.type === 'heading' && event.isNested && event.role !== 'document' && event.role !== 'name' ? [`${event.level} ${event.title}`] : []))),
    words: kindsOfWords(document, structure),
    skipped: (structure.lines.get(MAIN) ?? []).flatMap((kind, index) => (kind === 'skipped' && !CONDITION.test(lines[index] ?? '') ? [index + 1] : [])),
    includes: structure.events.flatMap((event) => (event.type === 'include' ? [{ from: event.place.file === MAIN ? null : event.place.file, line: event.place.line, target: event.target, file: event.file }] : [])),
    stored: structure.events.flatMap((event) => (event.type === 'entry' && event.name !== 'leveloffset' ? [event.value === null ? `${event.name}!` : `${event.name}=${event.value}`] : [])),
    ...valuesOf(document, structure),
    places: wrongPlaces(document, structure),
    faults: [...chapterFaults(document, structure), ...unsureFaults(document, structure), ...answerFaults(document, structure)],
  };
}

/**
 * Measures what the block reader finds. Its texts are searched for inline markup with plain patterns only, as that
 * is no matter of blocks.
 *
 * @param document - The document.
 * @returns What it finds.
 */
export function readWithBlockReader(document: ComparisonDocument): Reading {
  const structure = readMain(document);
  const headings = structure.events.filter((event) => event.type === 'heading').filter(({ isNested, title }) => !isNested && !INCLUDED_TITLE.test(title));
  const markup = structure.markup.filter((text) => text.isShown);
  const found = (isRead: (text: core.MarkupText) => boolean, pattern: RegExp): string[] =>
    markup.filter((text) => isRead(text)).flatMap((text) => [...inlineText(text, structure.attributes.has('compat-mode')).matchAll(pattern)].map((match) => match[1] ?? ''));
  const titlesOf = (isWanted: (heading: core.HeadingEvent) => boolean): string[] => headings.filter(isWanted).map((heading) => heading.title);
  return {
    headings: headings.filter(({ role, level }) => role === 'section' && level > 0).map(({ level, title }) => `${level} ${title}`),
    parts: titlesOf(({ role, level }) => role === 'document' || (role === 'section' && level === 0)),
    discrete: headings.filter(({ role }) => role === 'discrete').map(({ level, title }) => `${level} ${title}`),
    anchors: sorted([
      ...structure.events.flatMap((event) => (event.type === 'anchor' && event.isTarget ? [event.id] : [])),
      ...found((inline) => inline.substitutions.includes('macros'), /(?<!\\)\[\[\[?(\w+)(?=(?:, *.+?)? ?\]\])/g),
    ].filter((id) => isMeasuredAnchor(id))),
    references: sorted(found((inline) => core.readsCrossReferences(inline.substitutions), /<<(r[\dZ]+)/g)),
    entries: sorted([...structure.shownAttributes.keys()].filter((name) => ENTRY_NAMES.includes(name))),
    values: [...structure.shownAttributes].filter(([name]) => ENTRY_NAMES.includes(name)).map(([name, value]) => `${name}=${value.trimEnd()}`).toSorted(),
    unclosed: null,
    unclosedInAnyFile: structure.events.flatMap((event) => (event.type === 'unclosed' ? [event.context] : [])),
    ...structureOf(document, structure),
  };
}

/** What a style can make of the block a fence opens. Asciidoctor names an unclosed block now by its fence, now by its style. */
const STYLED_AS: Readonly<Record<string, readonly string[]>> = {
  open: ['comment', 'example', 'literal', 'listing', 'pass', 'quote', 'sidebar', 'source', 'verse', 'admonition', 'abstract', 'partintro'],
  listing: ['fenced_code', 'literal', 'source'],
  fenced_code: ['listing'],
  literal: ['listing', 'source'],
  example: ['admonition'],
  quote: ['verse'],
  pass: ['stem', 'latexmath', 'asciimath'],
};

/** If a warning can be about the same block as the one before it. The second time it can have the name of what its style makes of the block. */
const isNamedAgain = (name: string | undefined, before: string | undefined): boolean => name !== undefined && before !== undefined && (name === before || STYLED_AS[before]?.includes(name) === true);

/**
 * Whether the blocks that are never closed are those Asciidoctor warns of. It says some of them only on the console,
 * because the readers it gives the lines of a list item know no other place for a warning.
 */
function sameUnclosed(found: readonly string[], logged: readonly string[], onConsole: readonly string[]): boolean {
  // A block that may be of an included file as well has a question mark, and may be left out. So may one that is named
  // twice: Asciidoctor goes through some lines of a list item once more.
  const isOptional = (count: number): boolean => logged[count]?.endsWith('?') === true || (onConsole.length > 0 && isNamedAgain(logged[count], logged[count - 1]));
  const withOptional = (count: number): number[] => (isOptional(count) ? [count, ...withOptional(count + 1)] : [count]);
  // How many of the warnings can be accounted for so far, as a block may be named in either place.
  let counts = new Set(withOptional(0));
  for (const context of found) {
    const isNamed = (name: string | undefined): boolean => name !== undefined && (name === context || STYLED_AS[context]?.includes(name) === true);
    const isOnConsole = onConsole.some((name) => isNamed(name));
    counts = new Set([...counts].flatMap((count) => [...(isNamed(logged[count]?.replace('?', '')) ? withOptional(count + 1) : []), ...(isOnConsole ? [count] : [])]));
  }
  return counts.has(logged.length);
}

/** The kinds a line can have whose words end up in a block of Asciidoctor. */
const KINDS_OF_CONTEXTS: Readonly<Record<string, readonly string[]>> = {
  title: ['title'], 'block-title': ['block-title'], term: ['term'], item: ['item', 'term', 'text'], cell: ['table'], credit: ['text', 'attributes'], verse: ['text', 'verbatim'], listing: ['verbatim'], literal: ['verbatim'],
  pass: ['passthrough'], stem: ['passthrough'],
};
const PARAGRAPH_KINDS = ['text'];

/** Those of lines the render shows nothing of. */
const HIDDEN_KINDS: ReadonlySet<string> = new Set(['comment', 'skipped', 'unread', 'entry', 'author', 'revision', 'directive', 'include', 'attributes', 'fence']);

/** The words that stand on a line of another kind than the block Asciidoctor puts them in. */
function wrongWords(found: Readonly<Record<string, string>>, contexts: Readonly<Record<string, readonly string[]>>): string[] {
  return Object.entries(found).filter(([word, kind]) => {
    const blocks = contexts[word];
    // Cells that fill no row are dropped, and so are all in the last one.
    if (blocks === undefined) return !HIDDEN_KINDS.has(kind) && kind !== 'table';
    return !blocks.some((block) => (KINDS_OF_CONTEXTS[block] ?? PARAGRAPH_KINDS).includes(kind));
  }).map(([word]) => word);
}

/** The marks of references that stand for something else, or that the render never comes to although it is said to. */
function wrongReferences(found: StructureReading['replaced'], replaced: Readonly<Record<string, ReadonlyArray<string | null>>>): string[] {
  const isRight = (mark: string): boolean => {
    const values = replaced[mark];
    const ours = found[mark] ?? [];
    return values === undefined ? ours.every(({ isShown }) => !isShown) : ours.some(({ value }) => values.includes(value));
  };
  return [...new Set([...Object.keys(found), ...Object.keys(replaced)])].filter((mark) => !isRight(mark));
}

/** What Asciidoctor answers: the same measures, no entries and values where the document hides them, or why it has none. */
export type Answer = (Omit<Required<Reading>, 'entries' | 'unclosed' | 'unclosedInAnyFile' | 'words' | 'replaced' | 'places' | 'faults'> & {
  readonly entries: readonly string[] | null;
  readonly unclosed: readonly string[];
  readonly unclosedInAnyFile: readonly string[];
  readonly unclosedOnConsole: readonly string[];
  /** The kinds of the blocks each word ends up in. */
  readonly words: Readonly<Record<string, readonly string[]>>;
  /** By the number of its mark, the values a reference was replaced by. */
  readonly replaced: Readonly<Record<string, ReadonlyArray<string | null>>>;
}) | { readonly crash: string };

const isSame = (found: unknown, expected: unknown): boolean => JSON.stringify(found) === JSON.stringify(expected);

/**
 * The measures in which a reading differs from what Asciidoctor answers.
 *
 * @param reading - What our reader found.
 * @param answer - What Asciidoctor found; without an answer nothing differs.
 * @param measures - What to compare.
 * @returns The names of the measures.
 */
export function differences(reading: Reading, answer: Answer, measures = MEASURES): Measure[] {
  if ('crash' in answer) return [];
  return measures.filter((measure) => {
    if (measure === 'places' || measure === 'faults') return (reading[measure] ?? []).length > 0;
    if (measure === 'words') return wrongWords(reading.words ?? {}, answer.words).length > 0;
    if (measure === 'replaced') return reading.replaced !== undefined && wrongReferences(reading.replaced, answer.replaced).length > 0;
    // An image that is not on the page is not looked for.
    if (measure === 'images') return Object.entries(answer.images).some(([mark, source]) => reading.images !== undefined && reading.images[mark] !== source);
    if (measure === 'includes') return reading.includes !== undefined && !isSame(reading.includes.map((include, index) => (answer.includes[index]?.line === null ? { ...include, line: null } : include)), answer.includes);
    const found = reading[measure] ?? null;
    if (found === null || answer[measure] === null) return false;
    if (measure === 'unclosed' || measure === 'unclosedInAnyFile') return !sameUnclosed(reading[measure] ?? [], answer[measure], answer.unclosedOnConsole);
    return !isSame(found, answer[measure]);
  });
}
