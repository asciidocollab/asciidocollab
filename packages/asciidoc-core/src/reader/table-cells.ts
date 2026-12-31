import { textOf, type ListedAttributes } from './attribute-list';
import { joinParts, partOf, type SourceLine } from './source-line';
import { MAX_COPIED_CELLS, type Spent } from './spent';
import type { Pace } from './steps';
import type { Changeable } from './structure';

/** How the text of a cell is read: as a document of its own, as it stands, as any text, or as any text from a list of values. */
type CellContent = 'asciidoc' | 'literal' | 'text' | 'value';

/** A cell of a table. */
export interface TableCell {
  /** Its text, without the separator. */
  readonly lines: readonly SourceLine[];
  /** How they are to be read. */
  readonly content: CellContent;
  /** How often the render shows it, which is never when its row is not complete or has too many. */
  readonly shown: number;
  /** How many copies of it the render reads and drops. */
  readonly dropped: number;
  /** Whether it stands in the row of titles, in a row that is dropped above that, or in one first taken for the row of titles. */
  readonly isTitle: boolean;
}

/** What a table is read by. */
export interface TableFormat {
  /** What the lists above the table set. */
  readonly attributes: ListedAttributes;
  /** The line that opens the table, whose first character can say how its cells are written. */
  readonly fence: string;
  /** Whether it stands in a cell of another table, where cells begin with `!`. */
  readonly isNested: boolean;
  /** How many copies of cells the document has had so far, which is limited. */
  readonly spent: Pick<Spent, 'copiedCells'>;
}

/** A longer span, a higher repeat or more columns than anybody writes would only take time and memory. */
const MAX_COUNT = 1000;

const SEPARATORS: ReadonlyMap<string, string> = new Map([['psv', '|'], ['csv', ','], ['dsv', ':'], ['tsv', '\t']]);

/** How the cells of a table are written, by the first character of its fence. */
function formatByFence(fence: string): string {
  if (fence.startsWith(',')) return 'csv';
  return fence.startsWith(':') ? 'dsv' : 'psv';
}

const CELL_SPEC = /^(?:(\d+(?:\.\d*)?|\.\d+)([*+]))?(?:[<^>](?:\.[<^>]?)?|\.[<^>])?([a-z])?$/;
const COLUMN_SPEC = /^(?:(\d+)\*)?(?:[<^>](?:\.[<^>]?)?|\.[<^>])?(?:\d+%?|~)?([a-z])?$/;

/** What stands in front of a separator: over how many columns and rows the cell reaches, or how often it is repeated. */
interface CellSpec {
  readonly columns: number;
  readonly rows: number;
  readonly repeat: number;
  readonly style: CellContent | null;
}

const PLAIN_SPEC: CellSpec = { columns: 1, rows: 1, repeat: 1, style: null };

/** What a style letter makes of the text; null for a letter that is no style. */
function contentOf(letter: string | undefined): CellContent | null {
  if (letter === 'a') return 'asciidoc';
  if (letter === 'l') return 'literal';
  return letter !== undefined && 'dsemh'.includes(letter) ? 'text' : null;
}

const countOf = (digits: string | undefined): number => (digits ? Math.min(MAX_COUNT, Number.parseInt(digits, 10)) : 1);

function specOf(text: string): CellSpec | null {
  const match = CELL_SPEC.exec(text);
  if (match === null) return null;
  const [first, second] = (match[1] ?? '').split('.');
  const isSpan = match[2] === '+';
  const style = contentOf(match[3]);
  if (!isSpan) return { columns: 1, rows: 1, repeat: countOf(first), style };
  return { columns: Math.max(1, countOf(first)), rows: Math.max(1, countOf(second)), repeat: 1, style };
}

/** The content of each column as `cols` says it (`Parser.parseColspecs`). */
function columnsOf(cols: string): Array<CellContent | null> {
  const written = cols.replaceAll(' ', '');
  // No column is none that is said, so that the first row says how many there are.
  if (/^(?:0|[1-9]\d*)$/.test(written)) return Array.from({ length: countOf(written) }, () => null);
  const columns: Array<CellContent | null> = [];
  for (const record of written === '' ? [] : written.split(written.includes(',') ? ',' : ';')) {
    const match = COLUMN_SPEC.exec(record);
    if (match === null) continue;
    for (let count = countOf(match[1]); count > 0 && columns.length < MAX_COUNT; count--) columns.push(contentOf(match[2]));
  }
  return columns;
}

/** Where a value of comma separated data stands: before it, inside its quotes, right behind a quote, or none of these. */
type QuoteState = 'start' | 'inside' | 'behind-quote' | 'outside';

function quoteStateAfter(before: QuoteState, text: string): QuoteState {
  let state = before;
  for (let at = 0; at < text.length && state !== 'outside'; at++) {
    const isQuote = text[at] === '"';
    if (state === 'inside') state = isQuote ? 'behind-quote' : 'inside';
    else if (isQuote) state = 'inside';
    else if (state === 'behind-quote' || text[at].trim() !== '') state = 'outside';
  }
  return state;
}

/** The text of a cell while it is put together from parts of lines. */
class CellText {
  private lines: SourceLine[] = [];
  /** The parts of the line that goes on. */
  private open: SourceLine[] = [];
  private quoteState: QuoteState = 'start';

  /** Whether it has no line yet, at the start of one. */
  get isEmpty(): boolean {
    return this.lines.length === 0;
  }

  add(part: SourceLine): void {
    const last = this.open.at(-1);
    this.quoteState = quoteStateAfter(this.quoteState, part.text);
    if (last !== undefined && (last.file !== part.file || last.number !== part.number)) this.joinOpenLine();
    this.open.push(part);
  }

  endLine(): void {
    this.joinOpenLine();
    this.quoteState = quoteStateAfter(this.quoteState, '\n');
  }

  private joinOpenLine(): void {
    if (this.open.length > 0) this.lines.push(joinParts(this.open));
    this.open = [];
  }

  /** Whether the text, with some more behind it, starts with a quote that is not closed yet. */
  hasOpenQuote(more = ''): boolean {
    return quoteStateAfter(this.quoteState, more) === 'inside';
  }

  take(): readonly SourceLine[] {
    this.joinOpenLine();
    const { lines } = this;
    this.lines = [];
    this.quoteState = 'start';
    return lines;
  }
}

/** A cell with the place it has in its row. */
interface ReadCell {
  /** The same array for all copies of a cell. */
  readonly lines: readonly SourceLine[];
  readonly column: number;
  readonly style: CellContent | null;
  isShown: boolean;
  /** Whether the row looked like one of titles when the cell ended. */
  readonly isTakenForTitle: boolean;
}

const isBlankText = (line: SourceLine | undefined): boolean => line !== undefined && line.text.trim() === '';

/**
 * The lines of a value without its quotes, of which two in a row stand for one. A value whose quotes are not closed, or
 * go on behind them, is empty.
 */
function withoutQuotes(lines: readonly SourceLine[]): readonly SourceLine[] {
  const text = lines.map((line) => line.text).join('\n').trim();
  if (!text.startsWith('"')) return lines;
  if (text.length < 2 || !text.endsWith('"')) return [];
  return lines.map((line, index) => {
    const start = index === 0 ? line.text.indexOf('"') + 1 : 0;
    const end = index === lines.length - 1 ? line.text.lastIndexOf('"') : line.text.length;
    const parts = [partOf(line, start, start)];
    for (let at = start; at < end; ) {
      const pair = line.text.indexOf('""', at);
      const next = pair === -1 || pair + 1 >= end ? end : pair + 1;
      parts.push(partOf(line, at, next));
      at = next === end ? end : next + 1;
    }
    return joinParts(parts);
  });
}

/**
 * The lines of the document in an AsciiDoc cell, without blank ones around them. The first one keeps its indent only
 * where it stands below the separator of a cell, and not in comma separated data.
 */
function documentLines(cell: readonly SourceLine[], isBelowSeparator: boolean): SourceLine[] {
  const lines = [...cell];
  while (isBlankText(lines.at(-1))) lines.pop();
  const last = lines.at(-1);
  if (last === undefined) return lines;
  lines[lines.length - 1] = partOf(last, 0, last.text.trimEnd().length);
  const [first] = lines;
  if (first.text === '' && isBelowSeparator) return lines.slice(lines.findIndex((line) => line.text !== ''));
  while (isBlankText(lines[0])) lines.shift();
  const [inked] = lines;
  lines[0] = partOf(inked, inked.text.length - inked.text.trimStart().length);
  return lines;
}

/** The cells of a table as they are shown. Copies of a cell that are read the same way are one, which counts them. */
class FinishedCells {
  private readonly cells: TableCell[] = [];
  /** The documents in a row that was taken for one of titles until a line below it showed that it is none. */
  private readonly again: TableCell[] = [];
  private readonly copies = new Map<readonly SourceLine[], Array<Changeable<TableCell>>>();

  constructor(private readonly hasTitles: boolean) {}

  /** Counts a cell where another one is there with the same lines and content; false without one. */
  countsAsCopy({ lines, isShown }: ReadCell, content: CellContent): boolean {
    const same = this.copies.get(lines)?.find((copy) => copy.content === content);
    if (same === undefined) return false;
    same[isShown ? 'shown' : 'dropped']++;
    return true;
  }

  add({ lines, isShown, isTakenForTitle }: ReadCell, cell: Omit<TableCell, 'shown' | 'dropped'>): void {
    const counted = { ...cell, shown: isShown ? 1 : 0, dropped: isShown ? 0 : 1 };
    this.copies.set(lines, [...(this.copies.get(lines) ?? []), counted]);
    const isReadAgain = cell.content === 'asciidoc' && isTakenForTitle && !this.hasTitles;
    (isReadAgain ? this.again : this.cells).push(counted);
  }

  /** All of them. Those that are read once more come last. */
  get all(): TableCell[] {
    return [...this.cells, ...this.again];
  }
}

/** Goes through the lines of a table (`Parser.parseTable` and `Table.ParserContext`). */
class TableScanner {
  private readonly format: string;
  private readonly separator: string;
  private readonly columns: ReadonlyArray<CellContent | null>;
  private readonly rows: ReadCell[][] = [];
  private header: 'none' | 'implicit' | 'sure' = 'none';
  /** The number of columns, or -1 until the first row has said it. */
  private width: number;
  private readonly text = new CellText();
  private readonly specs: CellSpec[] = [];
  private isOpen = false;
  /** The number of the line that, when it starts no cell, shows that the first row goes on and is none of titles. */
  private boundary: number | null = null;
  private row: ReadCell[] = [];
  /** Whether there is a row that is shown. */
  private hasRow = false;
  /** The columns the current row has filled. */
  private filled = 0;
  /** The columns cells of rows above reach down into, for this row and those below. */
  private spans: number[] = [0];
  /** The lines that began with a cell, less one. */
  private cellLine = -1;
  private at = 0;

  constructor(private readonly lines: readonly SourceLine[], private readonly table: TableFormat) {
    const { attributes, fence, isNested } = table;
    const written = textOf(attributes, 'format') ?? formatByFence(fence);
    const usual = SEPARATORS.get(written);
    const known = usual === undefined ? 'psv' : written;
    const separator = textOf(attributes, 'separator')?.replace(/^\\t$/, '\t');
    const usualSeparator = known === 'psv' && isNested ? '!' : (usual ?? '|');
    this.format = known === 'tsv' ? 'csv' : known;
    this.separator = separator || usualSeparator;
    this.columns = columnsOf(textOf(attributes, 'cols') ?? '');
    this.width = this.columns.length === 0 ? -1 : this.columns.length;
    const isFilledAtOnce = this.skipBlankLines() === 0;
    if (attributes.has('header-option')) this.header = 'sure';
    else if (isFilledAtOnce && !attributes.has('noheader-option')) this.header = 'implicit';
  }

  *read(pace: Pace): Generator<void, TableCell[]> {
    for (let count = 0; this.at < this.lines.length; count++) {
      const line = this.lines[this.at++];
      pace.count();
      if (pace.isDue()) yield;
      const rest = this.partToRead(line, count);
      if (count === 0) this.lookBelowFirst();
      this.readLine(line, rest);
      // A value in quotes goes on below the first line, which is no row by itself then.
      if (count === 0 && this.boundary !== null && this.isInQuotes) this.dropHeader();
      if (!this.isOpen) this.skipBlankLines();
      else if (this.at >= this.lines.length) this.closeCell(true);
    }
    this.closeRow(false);
    return yield* this.finish(pace);
  }

  /** What is left of a line behind the separator it starts with, or null for a blank line in a cell. */
  private partToRead(line: SourceLine, count: number): SourceLine | null {
    if (count > 0 && line.text === '') {
      if (this.boundary !== null) this.boundary++;
      return null;
    }
    if (this.format !== 'psv') return line;
    const start = this.startOfCell(line);
    if (start !== null) this.boundary = null;
    else if (this.boundary === count) this.dropHeader();
    return start ?? line;
  }

  /** Only a first line with a blank one below it can be a row of titles, where nothing says that it is one. */
  private lookBelowFirst(): void {
    if (this.header !== 'implicit') return;
    if (this.lines[this.at]?.text === '') this.boundary = 1;
    else this.header = 'none';
  }

  private dropHeader(): void {
    this.header = 'none';
    this.boundary = null;
  }

  private get isInQuotes(): boolean {
    return this.format === 'csv' && this.isOpen && this.text.hasOpenQuote();
  }

  /** The cells as they are shown. A row of titles has no styles. */
  private *finish(pace: Pace): Generator<void, TableCell[]> {
    const finished = new FinishedCells(this.header !== 'none');
    // The titles are the first row that is shown. What is dropped above them is read as they are.
    let isTitle = this.header !== 'none';
    for (const row of this.rows) {
      pace.count();
      if (pace.isDue()) yield;
      for (const cell of row) {
        const content = this.contentOf(cell, isTitle);
        if (finished.countsAsCopy(cell, content)) continue;
        const lines = this.linesFor(cell, content);
        finished.add(cell, { lines, content, isTitle: isTitle || cell.isTakenForTitle });
      }
      if (row.some((cell) => cell.isShown)) isTitle = false;
    }
    return finished.all;
  }

  private linesFor({ lines }: ReadCell, content: CellContent): readonly SourceLine[] {
    const value = this.format === 'csv' ? withoutQuotes(lines) : lines;
    return content === 'asciidoc' ? documentLines(value, this.format === 'psv') : value;
  }

  private contentOf(cell: ReadCell, isTitle: boolean): CellContent {
    const content = isTitle ? 'text' : (cell.style ?? this.columns[cell.column] ?? 'text');
    return content !== 'asciidoc' && this.format !== 'psv' ? 'value' : content;
  }

  private skipBlankLines(): number {
    const start = this.at;
    while (this.lines[this.at]?.text === '') this.at++;
    return this.at - start;
  }

  /** Starts a cell where the line begins with a separator or with what stands in front of one. */
  private startOfCell(line: SourceLine): SourceLine | null {
    const at = line.text.indexOf(this.separator);
    if (at === -1) return null;
    const before = line.text.slice(0, at);
    const spec = at === 0 ? PLAIN_SPEC : (before.trim() === '' ? null : specOf(before.replace(/^[ \t]+/, '')));
    if (spec === null) return null;
    this.specs.push(spec);
    if (this.isOpen) this.closeCell(true);
    this.cellLine++;
    // Asciidoctor leaves out one character, however long the separator is, where the line begins with it.
    return partOf(line, at === 0 ? 1 : at + this.separator.length);
  }

  /** Reads the cells of a line; `start` is what is left of it after its start, or null for a blank line in a cell. */
  private readLine(line: SourceLine, start: SourceLine | null): void {
    if (start === null) {
      if (this.format === 'psv' ? this.text.isEmpty : !(this.format === 'csv' && this.isOpen)) return;
      this.text.add(partOf(line, 0));
      this.text.endLine();
      this.isOpen ||= this.format === 'psv';
      return;
    }
    const { text } = start;
    let from = 0;
    for (let at = text.indexOf(this.separator); at !== -1; at = text.indexOf(this.separator, from)) {
      const before = partOf(start, from, at);
      from = at + this.separator.length;
      const isAtEnd = from === text.length;
      if (this.format === 'csv' && this.text.hasOpenQuote(before.text)) {
        this.text.add(before);
        this.text.add(partOf(start, at, from));
        if (isAtEnd) return;
      } else if (this.format !== 'csv' && before.text.endsWith('\\')) {
        this.text.add(partOf(before, 0, before.text.length - 1));
        this.text.add(partOf(start, at, from));
        if (!isAtEnd) continue;
        this.text.endLine();
        this.isOpen = true;
        return;
      } else {
        this.addLastPart(before);
        this.closeCell(false);
        if (!isAtEnd) continue;
        if (this.format === 'psv') this.isOpen = true;
        else this.closeCell(true);
        return;
      }
    }
    this.endLine(partOf(start, from));
  }

  /** Adds the text in front of a separator, without what belongs to the next cell. */
  private addLastPart(before: SourceLine): void {
    if (this.format !== 'psv') return this.text.add(before);
    const start = Math.max(before.text.lastIndexOf(' '), before.text.lastIndexOf('\t')) + 1;
    const spec = start === 0 ? null : specOf(before.text.slice(start));
    this.specs.push(spec ?? PLAIN_SPEC);
    this.text.add(spec === null ? before : partOf(before, 0, before.text.slice(0, start).trimEnd().length));
  }

  private endLine(rest: SourceLine): void {
    this.text.add(rest);
    this.text.endLine();
    if (this.format === 'psv' || (this.format === 'csv' && this.text.hasOpenQuote())) this.isOpen = true;
    else this.closeCell(true);
  }

  private closeCell(isAtLineEnd: boolean): void {
    const lines = this.text.take();
    const spec = this.format === 'psv' ? (this.specs.shift() ?? PLAIN_SPEC) : PLAIN_SPEC;
    const { spent } = this.table;
    const repeat = spent.copiedCells < MAX_COPIED_CELLS ? spec.repeat : 1;
    spent.copiedCells += repeat - 1;
    for (let count = 1; count <= repeat; count++) {
      const cell: ReadCell = { lines, column: this.row.length, style: spec.style, isShown: true, isTakenForTitle: this.header === 'implicit' && !this.hasRow };
      this.row.push(cell);
      for (let below = 1; below < spec.rows; below++) this.spans[below] = (this.spans[below] ?? 0) + spec.columns;
      this.filled += spec.columns;
      const missing = this.width === -1 ? 0 : this.width - this.filled - this.spans[0];
      if (missing <= 0 && (this.width !== -1 || this.cellLine > 0 || (isAtLineEnd && count === repeat))) this.closeRow(missing === 0);
    }
    this.isOpen = false;
  }

  private closeRow(isShown: boolean): void {
    if (!isShown) {
      for (const cell of this.row) cell.isShown = false;
    }
    this.hasRow ||= isShown;
    if (this.width === -1) this.width = this.filled;
    this.rows.push(this.row);
    this.row = [];
    this.filled = 0;
    this.spans.shift();
    this.spans[0] ??= 0;
  }
}

/**
 * Splits the lines between the fences of a table into its cells.
 *
 * @param lines - The lines, without line comments.
 * @param table - What says how they are written.
 * @param pace - Says when to pause.
 * @returns The cells, in order.
 */
export const readTableCells = (
  lines: readonly SourceLine[],
  table: TableFormat,
  pace: Pace,
): Generator<void, TableCell[]> => new TableScanner(lines, table).read(pace);
