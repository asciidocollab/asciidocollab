import { isFirstTime, type FencedBlock, type FoundUse, type HeadingEvent, type KindOfUse, type LineKind, type OwnReadings, type Reading } from '@asciidocollab/asciidoc-core';

/** A title in a file. */
export interface FileTitle {
  /** The number of its line. */
  readonly line: number;
  /** The level the render gives it, 0 for the title of the document. */
  readonly level: number;
  /** As it is shown, without its markup. */
  readonly title: string;
  /** The id the render makes for it, or null where it has another one or none. */
  readonly madeId: string | null;
  /** Whether it belongs to no section. */
  readonly isDiscrete: boolean;
  /** Whether the line below makes it a title. */
  readonly isUnderlined: boolean;
  /** Whether it stands in a table of its file, where it has a size but belongs to no section. */
  readonly isInCell: boolean;
  /** Whether the document shows it. Otherwise a condition leaves it out. */
  readonly isShown: boolean;
}

/** What the lines of one file are. */
export interface FileReading {
  /** By their lines. */
  readonly titles: readonly FileTitle[];
  /** The numbers of the lines that are left out wherever the file is included, the conditions themselves not among them. */
  readonly leftOut: ReadonlySet<number>;
  /** The numbers of the lines nobody knows anything of, as their conditions are too many to meet each. */
  readonly unknown: ReadonlySet<number>;
  /** Where its lines set attributes, refer to them or ask for them in a condition, in their order. */
  readonly uses: readonly FoundUse[];
  /** The numbers of the lines that nobody reads as sentences: code, comments, fences, and entries with their values. */
  readonly noProse: ReadonlySet<number>;
}

/** What an empty file is. */
export const NOTHING_READ: FileReading = { titles: [], leftOut: new Set(), unknown: new Set(), uses: [], noProse: new Set() };

/** The uses that {@link FileReading} has. */
export const USES_IN_EDITOR: ReadonlySet<KindOfUse> = new Set(['definition', 'reference', 'condition']);

const NO_PROSE: ReadonlySet<LineKind | undefined> = new Set(['passthrough', 'comment', 'fence', 'entry']);

/**
 * Finds the lines of a file with code. A verse stands as it is written too, and is a text all the same.
 *
 * @param own - One of the readings the lines are judged by, with those it is for.
 * @param file - The name of the file.
 * @returns The numbers of the lines.
 */
export function codeLinesOf({ reading, lines }: Pick<OwnReadings['readings'][number], 'reading' | 'lines'>, file: string): number[] {
  const kinds = reading.lines.get(file) ?? [];
  const written = [...lines].filter((line) => kinds[line - 1] === 'verbatim');
  if (written.length === 0) return written;
  const verses = new Set(reading.markup.flatMap((text) => (text.substitutions.includes('post_replacements') ? text.lines.flatMap(({ place }) => (place.file === file ? [place.line] : [])) : [])));
  return written.filter((line) => !verses.has(line));
}

/** Whether the table of a title begins in the file itself, and not around the file. */
const isInOwnTable = ({ isNested, place }: HeadingEvent, blocks: readonly FencedBlock[]): boolean =>
  isNested && blocks.some(({ opening, closing }) => opening.file === place.file && opening.line < place.line && (closing?.line ?? Infinity) > place.line);

const titleOf = (heading: HeadingEvent, id: string | null, blocks: readonly FencedBlock[], isShown: boolean): FileTitle => ({
  line: heading.place.line, level: heading.level, title: heading.shownTitle.trim(), madeId: heading.id === null ? id : null,
  isDiscrete: heading.role === 'discrete', isUnderlined: heading.isUnderlined, isInCell: isInOwnTable(heading, blocks), isShown,
});

/** Puts titles in order. A document that includes itself has each of its lines several times. */
function ordered(titles: readonly FileTitle[]): FileTitle[] {
  const seen = new Set<number>();
  return titles.filter(({ line }) => !seen.has(line) && seen.add(line)).toSorted((one, other) => one.line - other.line);
}

/**
 * Says what the lines of a file are, each as the reading it is judged by has it.
 *
 * @param own - The readings with their lines.
 * @param file - The name of the file.
 * @param lineCount - How many lines the file has.
 * @param uses - Those of attributes in them.
 * @returns The titles, the lines that are left out, and what else {@link FileReading} has.
 */
export function fileReadingOf({ readings, isExact }: OwnReadings, file: string, lineCount: number, uses: readonly FoundUse[]): FileReading {
  // That of the document comes first. For a file that only a condition brings in it is the one that does.
  const shown = readings.at(0);
  if (shown === undefined) return NOTHING_READ;
  // Another reading has only the blocks that the first one has not.
  const titles = readings.flatMap((own) => own.headings.map(({ heading, names }) => titleOf(heading, names.at(0) ?? null, own === shown ? own.reading.blocks : [...shown.reading.blocks, ...own.reading.blocks], own === shown)));
  const leftOut = new Set<number>();
  const kinds = shown.reading.lines.get(file) ?? [];
  // No condition leaves out what an include does not take.
  for (let line = 1; line <= lineCount; line++) if (!shown.lines.has(line) && kinds[line - 1] !== 'unread') leftOut.add(line);
  const unknown = isExact ? [] : [...leftOut].filter((line) => !readings.some(({ lines }) => lines.has(line)));
  const noProse = new Set<number>();
  for (const { reading, lines } of readings) {
    const own = reading.lines.get(file) ?? [];
    for (const line of lines) {
      if (own[line - 1] === 'directive') leftOut.delete(line);
      if (NO_PROSE.has(own[line - 1])) noProse.add(line);
    }
    for (const line of codeLinesOf({ reading, lines }, file)) noProse.add(line);
  }
  return { titles: ordered(titles), leftOut, unknown: new Set(unknown), uses, noProse };
}

/**
 * Tells whether the same lines of a text are sentences in two readings of it.
 *
 * @param one - What is known of its lines.
 * @param other - What was known before.
 * @returns False where another line is code, or an entry.
 */
export const hasSameProse = ({ noProse: one }: Pick<FileReading, 'noProse'>, { noProse: other }: Pick<FileReading, 'noProse'>): boolean =>
  one === other || (one.size === other.size && [...one].every((line) => other.has(line)));

/** What can be said early of the lines of a file. */
export type EarlyReading = Pick<FileReading, 'titles' | 'leftOut'>;

/**
 * Says the same as far as the document shows the lines, before anybody has looked at its conditions.
 *
 * @param reading - That of the document.
 * @param file - The name of the file.
 * @returns The titles without their ids, and the lines that are left out.
 */
export function shownReadingOf(reading: Reading, file: string): EarlyReading {
  const titles = reading.events.flatMap((event) => (event.type === 'heading' && event.place.file === file && isFirstTime(reading, event.place) ? [titleOf(event, null, reading.blocks, true)] : []));
  const leftOut = (reading.lines.get(file) ?? []).flatMap((kind, index) => (kind === 'skipped' ? [index + 1] : []));
  return { titles: ordered(titles), leftOut: new Set(leftOut) };
}

/**
 * Adds the lines that no include takes, as the file has them by itself. The document has nothing to say of them, and
 * their author still sees what they are.
 *
 * @param reading - What the document says of the lines of a file.
 * @param alone - What the file says of them by itself.
 * @param isTaken - Whether the document can show a line.
 * @returns What all lines are.
 */
export function withLinesNotTaken(reading: FileReading, alone: FileReading, isTaken: (line: number) => boolean): FileReading {
  const added = (lines: ReadonlySet<number>): number[] => [...lines].filter((line) => !isTaken(line));
  return {
    ...earlyWithLinesNotTaken(reading, alone, isTaken),
    unknown: new Set([...reading.unknown, ...added(alone.unknown)]), noProse: new Set([...reading.noProse, ...added(alone.noProse)]),
    // The document has these by their text alone.
    uses: [...reading.uses.filter(({ line }) => isTaken(line)), ...alone.uses.filter(({ line }) => !isTaken(line))].toSorted((one, other) => one.place.from - other.place.from),
  };
}

/**
 * Does the same for what is known early.
 *
 * @param reading - What the document says of the lines of a file.
 * @param alone - What the file says of them by itself.
 * @param isTaken - Whether the document can show a line.
 * @returns The titles and the lines that are left out.
 */
export const earlyWithLinesNotTaken = (reading: EarlyReading, alone: EarlyReading, isTaken: (line: number) => boolean): EarlyReading => ({
  titles: ordered([...reading.titles, ...alone.titles.filter(({ line }) => !isTaken(line))]),
  leftOut: new Set([...reading.leftOut, ...[...alone.leftOut].filter((line) => !isTaken(line))]),
});
