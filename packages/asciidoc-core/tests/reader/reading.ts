import { DocumentReadings, idsOfFileInSteps, readIdsInSteps, readStructure, type DeadLinks, type DocumentIds, type DocumentStructure, type FileIds, type LineKind, type ReadOptions, type StructureEvent } from '../../src/reader';
import { inOneGo } from '../../src/reader/steps';
import { resolveReference } from '../../src/symbols';
import type { ProjectSymbol, Reference } from '../../src/types';
import { attributesDefinedIn, namesUsedIn } from '../project/project';

/** What a test reads a document with. */
export interface Surroundings {
  /** The attributes the render sets. */
  readonly attributes?: Readonly<Record<string, string>>;
  /** Those no entry changes. */
  readonly locked?: readonly string[];
  /** Those a file around this one has unset. */
  readonly unset?: readonly string[];
  /** The files it can include; without them no include is resolved. */
  readonly files?: Readonly<Record<string, string>>;
  readonly start?: ReadOptions['start'];
  readonly answers?: Readonly<Record<string, boolean>>;
}

/** The name every test reads its document under. */
export const MAIN = 'main.adoc';

/** The options of the reader for the surroundings a test gives. */
export function optionsFor({ attributes = {}, locked = [], unset = [], files, start = 'document', answers = {} }: Surroundings = {}): ReadOptions {
  return {
    file: MAIN,
    attributes: new Map(Object.entries(attributes)),
    locked: new Set(locked),
    unset: new Set(unset),
    start,
    answers: new Map(Object.entries(answers)),
    ...(files && { resolveInclude: (target: string) => (files[target] === undefined ? 'missing' : { file: target, content: files[target] }) }),
  };
}

export const read = (text: string, surroundings?: Surroundings): DocumentStructure => readStructure(text, optionsFor(surroundings));

/** The ids and cross references of a document. */
export const readIds = (readings: DocumentReadings): DocumentIds => inOneGo(readIdsInSteps(readings));

/** The cross references of a file that lead nowhere. */
export const deadLinksOf = (readings: DocumentReadings, file: string, isNamed: (name: string) => boolean): DeadLinks => inOneGo(readings.deadLinksInSteps(file, isNamed));

/** Those of one file of a project, given what is known of the document that includes it. */
export const idsOfFile = (content: string, options: ReadOptions, book: DocumentIds | null): FileIds =>
  inOneGo(idsOfFileInSteps(new DocumentReadings(content, options), () => new DocumentReadings(content, { ...options, start: 'chapter' }), book));

/** What each line of the document is. */
export const kindsOf = (text: string, surroundings?: Surroundings): readonly LineKind[] => read(text, surroundings).lines.get(MAIN) ?? [];

/** The events of one type. */
export function eventsOf<Type extends StructureEvent['type']>(type: Type, text: string, surroundings?: Surroundings): Array<Extract<StructureEvent, { type: Type }>> {
  return read(text, surroundings).events.filter((event): event is Extract<StructureEvent, { type: Type }> => event.type === type);
}

/** The titles, each as `role level title`. */
export const titlesOf = (text: string, surroundings?: Surroundings): string[] => eventsOf('heading', text, surroundings).map(({ role, level, title }) => `${role} ${level} ${title}`);

/** The ids a cross reference can lead to. */
export const idsOf = (text: string, surroundings?: Surroundings): string[] => eventsOf('anchor', text, surroundings).filter((anchor) => anchor.isTarget).map((anchor) => anchor.id);

/** The texts whose inline markup the render shows. */
export const shownTextsOf = (text: string, surroundings?: Surroundings): string[] => read(text, surroundings).markup.filter((text) => text.isShown).flatMap((text) => text.lines.map((line) => line.text));

/** Every title, anchor and attribute a file defines. */
export const symbolsIn = (file: string, content: string, attributes?: ReadonlyMap<string, string>): ProjectSymbol[] =>
  [...idsOfFile(content, { file, attributes }, null).symbols, ...attributesDefinedIn(file, content)].toSorted((a, b) => a.range.from - b.range.from);

/** Every reference in a file, in the order it stands there. */
export const referencesIn = (file: string, content: string): Reference[] =>
  [...idsOfFile(content, { file }, null).references, ...namesUsedIn(file, content)].toSorted((a, b) => a.range.from - b.range.from);

/** The files of a project, and one of them, which its main file may include. */
interface FileInProject {
  /** The main file; none when a file is read by itself. */
  readonly rootFileId: string | null;
  readonly fileId: string;
  readonly readContent: (file: string) => string | null;
  readonly resolveInclude: (from: string, target: string) => string | null;
  readonly seedAttributes?: ReadonlyMap<string, string>;
}

/** How far the titles at the top of a file are moved where the document has it first; 0 where it does not have it. */
export function offsetAtTheTopOf({ rootFileId, fileId, readContent, resolveInclude, seedAttributes = new Map() }: FileInProject): number {
  const contentOf = (file: string): string | null => {
    const content = readContent(file);
    return file === fileId && content !== null ? `[discrete]\n== Probe\n\n${content}` : content;
  };
  const file = rootFileId ?? fileId;
  const { events } = readStructure(contentOf(file) ?? '', {
    ...optionsFor(),
    file,
    attributes: seedAttributes,
    resolveInclude: (target, from) => {
      const included = resolveInclude(from, target);
      const content = included === null ? null : contentOf(included);
      return included === null || content === null ? 'missing' : { file: included, content };
    },
  });
  const probe = events.find((event) => event.type === 'heading' && event.title === 'Probe');
  return probe?.type === 'heading' ? probe.level - 1 : 0;
}

/**
 * Says what the texts of a project have, whatever their conditions are.
 *
 * @param texts - Those of all its files.
 */
export function namedIn(texts: Iterable<string>): (target: string) => boolean {
  const symbols = [...texts].flatMap((text) => symbolsIn('', text));
  return (target) => resolveReference({ kind: 'xref', target, fileId: '', range: { from: 0, to: 0 } }, symbols) !== 'unresolved';
}
