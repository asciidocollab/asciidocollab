import { DocumentReadings, filesOf, type FoundUse, type IncludeEvent, type ReadOptions } from '../../src/reader';
import { inOneGo } from '../../src/reader/steps';
import type { ProjectSymbol, Reference, TextRange } from '../../src/types';

/** Gives the text of a file, or null where there is none. */
export type ReadContent = (file: string) => string | null;
/** Says which file an include names. */
export type ResolveInclude = (from: string, target: string) => string | null;
type Values = ReadonlyMap<string, string>;

/** The files a document can include. */
export interface Included {
  /** The name of the document. */
  readonly fileId: string;
  readonly readContent: ReadContent;
  readonly resolveInclude: ResolveInclude;
  /** The attributes the render sets. */
  readonly seedAttributes?: Values;
}

/** What a document starts with. */
export interface Start {
  /** The options of the project, which every line of a document replaces. */
  readonly projectDefaults?: Values;
  /** What the files around it have set. */
  readonly inherited?: Values;
  /** What they have unset. */
  readonly inheritedUnsets?: ReadonlySet<string>;
  readonly includes?: Included;
}

const NONE: Values = new Map();
const lowered = (values: Values = NONE): Array<[string, string]> => [...values].map(([name, value]) => [name.toLowerCase(), value]);

/** How a document is read among its files. */
function optionsOf(file: string, attributes: Values, included?: Pick<Included, 'readContent' | 'resolveInclude'>): ReadOptions {
  return {
    file, attributes,
    ...(included && {
      resolveInclude: (target: string, from: string, open: ReadonlySet<string>) => {
        const found = included.resolveInclude(from, target);
        const content = found === null || open.has(found) ? null : included.readContent(found);
        return found === null || content === null ? 'missing' : { file: found, content };
      },
    }),
  };
}

/** What a document has at its start, given what the render sets. */
const startWith = (given: Values): Values => new DocumentReadings('', { file: '', attributes: given }).read(NONE, true).attributes;

/** What a document has set itself, and not the render. */
function setIn(values: Values, given: Values = NONE): Map<string, string> {
  const start = startWith(given);
  return new Map([...values].filter(([name, value]) => start.get(name) !== value && name !== 'doctitle'));
}

/** What is known at a place of a document. */
export interface Position {
  /** The attributes there. */
  readonly scope: Values;
  /** Whether the page has it. */
  readonly rendered: boolean;
  /** Whether nothing above it was left out for its size. */
  readonly complete: boolean;
}

/** The name of a file that is included above a place, to see what holds there. */
const probeOf = (index: number): string => `probe-${index}`;
const isProbe = (name: string): boolean => name.startsWith('probe-');

/** What holds at the lines that some characters stand on. */
export function positionsAt(content: string, positions: readonly number[], { projectDefaults, inherited, inheritedUnsets = new Set(), includes }: Start = {}): Position[] {
  const lineStarts = positions.map((position) => content.lastIndexOf('\n', position - 1) + 1);
  let asked = '';
  let last = 0;
  // By place, its line in the text that is read.
  const lines = new Map<number, number>();
  for (const [index, from] of [...lineStarts.entries()].toSorted((one, other) => one[1] - other[1])) {
    lines.set(index, content.slice(0, from).split('\n').length + lines.size + 1);
    asked += `${content.slice(last, from)}include::${probeOf(index)}[]\n`;
    last = from;
  }
  asked += content.slice(last);
  const file = includes?.fileId ?? 'f';
  const attributes = new Map([...lowered(includes?.seedAttributes), ...lowered(projectDefaults), ...lowered(inherited)]);
  for (const name of inheritedUnsets) attributes.delete(name);
  const readings = new DocumentReadings(asked, {
    ...optionsOf(file, attributes, {
      readContent: (name) => (isProbe(name) ? ':probe:' : includes?.readContent(name) ?? null),
      resolveInclude: (from, target) => (isProbe(target) ? target : includes?.resolveInclude(from, target) ?? null),
    }),
    unset: inheritedUnsets,
  });
  const reading = readings.read(NONE, true);
  const given = new Map(lowered(includes?.seedAttributes));
  const kinds = reading.lines.get(file) ?? [];
  const isRead = (line = 0): boolean => kinds[line - 1] !== 'skipped' && kinds[line - 1] !== 'directive';
  return positions.map((_, index) => {
    const start = readings.startOf(probeOf(index));
    const known = start ?? inOneGo(readings.startUnderConditionInSteps(probeOf(index)));
    return { scope: setIn(known?.text ?? NONE, given), rendered: start !== null && isRead(lines.get(index)), complete: known !== null && !reading.isLimited };
  });
}

/** The attributes at the lines that some characters stand on. */
export const scopesAt = (content: string, positions: readonly number[], start?: Start): Values[] => positionsAt(content, positions, start).map(({ scope }) => scope);

/** What a document sets itself. */
export function ownAttributes(content: string, start: Values | null = null, { includes }: Start = {}): Map<string, string> {
  const attributes = new Map([...lowered(includes?.seedAttributes), ...lowered(start ?? NONE)]);
  const reading = new DocumentReadings(content, optionsOf(includes?.fileId ?? 'f', attributes, includes)).read(NONE, true);
  return setIn(reading.shownAttributes, attributes);
}

/** What conditions below the last line of a document find of what it has set. */
export const setForConditions = (content: string): Map<string, string> => setIn(new DocumentReadings(content, { file: 'f' }).read(NONE, true).attributes);

/** What a file sets, and what the files around it have set above it. */
export function scopeOf({ rootFileId, fileId, readContent, resolveInclude, seedAttributes = NONE }: Omit<Included, 'fileId'> & { readonly rootFileId: string | null; readonly fileId: string }): { readonly values: Values } {
  const content = readContent(fileId);
  const given = new Map(lowered(seedAttributes));
  const start = rootFileId === null || rootFileId === fileId ? null : new DocumentReadings(readContent(rootFileId) ?? '', optionsOf(rootFileId, seedAttributes, { readContent, resolveInclude })).startOf(fileId);
  if (content === null) return { values: new Map() };
  const unset = new Set(start === null ? [] : [...startWith(given).keys()].filter((name) => !start.parser.has(name)));
  const reading = new DocumentReadings(content, {
    ...optionsOf(fileId, start?.parser ?? seedAttributes, { readContent, resolveInclude }),
    ...(start !== null && { start: 'chapter', startInText: start, unset }),
  }).read(NONE, true);
  return { values: setIn(reading.shownAttributes, given) };
}

/** An include that was followed. */
interface Edge {
  readonly from: string;
  readonly to: string;
  readonly range: TextRange;
}

/** The files a document reaches. */
export interface FileTree {
  readonly nodes: readonly string[];
  /** Those it only shows as they are written. */
  readonly examples: readonly string[];
  readonly edges: readonly Edge[];
  readonly missing: ReadonlyArray<{ readonly file: string; readonly target: string; readonly range: TextRange; readonly isExample: boolean }>;
}

/** The same with what each of them starts with. */
export interface FilesReached {
  readonly tree: FileTree;
  /**
   * What the files above it have set where a file is included first. Undefined for one that is only shown as it is written.
   *
   * @param file - Its name.
   */
  readonly inheritedBy: (file: string) => Values | undefined;
  /**
   * The same with all that the render sets.
   *
   * @param file - Its name.
   */
  readonly startOf: (file: string) => Values | undefined;
  /** Whether the document is not larger than what is read of one. */
  readonly isWithinLimits: boolean;
}

/** Follows the includes of a document. */
export function filesFrom(root: string, readContent: ReadContent, resolveInclude: ResolveInclude, seed: Values = NONE): FilesReached {
  const readings = new DocumentReadings(readContent(root) ?? '', optionsOf(root, seed, { readContent, resolveInclude }));
  const reading = readings.read(NONE, true);
  const { files, examples, missing } = filesOf(reading, root);
  const edges = new Map(reading.events.filter((event): event is IncludeEvent => event.type === 'include').flatMap(({ file, place: { file: from, from: start, to } }) =>
    (file === null ? [] : [[`${from} ${start} ${file}`, { from, to: file, range: { from: start, to } }]])));
  const startOf = (file: string): Values | undefined => readings.startOf(file)?.text;
  return {
    tree: { nodes: files, examples: [...examples], edges: [...edges.values()], missing }, isWithinLimits: !reading.isLimited,
    inheritedBy: (file) => {
      const start = startOf(file);
      return start && setIn(start, seed);
    },
    startOf,
  };
}

/** Those a document reaches. */
export const treeFrom = (...project: Parameters<typeof filesFrom>): FileTree => filesFrom(...project).tree;

/** What a file defines and uses, whatever its conditions are. */
function usesIn(file: string, content: string, attributes: Values = NONE): readonly FoundUse[] {
  const readings = new DocumentReadings(content, { file, attributes });
  return inOneGo(readings.usesOfLinesInSteps({ files: [file], kinds: new Set(['definition', 'reference', 'image', 'include']) })).get(file) ?? [];
}

/** The attributes a file defines. */
export const attributesDefinedIn = (file: string, content: string): ProjectSymbol[] => usesIn(file, content).flatMap(({ kind, value, name, place: { from, to } }) =>
  (kind === 'definition' && value !== null ? [{ kind: 'attribute', name, fileId: file, range: { from, to } }] : []));

/** The attributes, images and files that a file names. */
export const namesUsedIn = (file: string, content: string): Reference[] => usesIn(file, content).flatMap(({ kind, name, whole: { from, to } }): Reference[] => {
  if (kind === 'definition' || kind === 'condition') return [];
  return [{ kind: kind === 'reference' ? 'attributeRef' : kind, target: name, fileId: file, range: { from, to } }];
});

/** What stands on the page for each attribute reference in the text of a file, without those that have no value. */
export const shownValuesIn = (content: string, seed: Values = NONE): Array<TextRange & { readonly value: string }> => usesIn('f', content, new Map(lowered(seed))).flatMap(({ kind, value, whole: { from, to } }) =>
  (kind === 'reference' && typeof value === 'string' ? [{ from, to, value }] : []));

/** What the entries of a file cover. */
export const entriesIn = (content: string): string[] => usesIn('f', content).flatMap(({ kind, whole: { from, to } }) =>
  (kind === 'definition' && content[from] === ':' ? [content.slice(from, to)] : []));
