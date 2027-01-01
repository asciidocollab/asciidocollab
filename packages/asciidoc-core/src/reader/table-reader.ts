import type { ListedAttributes } from './attribute-list';
import type { BlockText } from './block-text';
import type { DocumentAttributes } from './document-attributes';
import { LINES_AS_CELL } from './document-parts';
import type { FileStarts } from './file-starts';
import { LineList } from './line-reader';
import type { DocumentContext } from './lines-above';
import type { Nesting } from './nesting';
import { Preprocessor, type PreprocessorContext } from './preprocessor';
import { isBlank, type SourceLine } from './source-line';
import { MAX_COPIED_LINES, type Spent } from './spent';
import type { ValuesAhead } from './text-body';
import type { Checkpoint } from './structure-recorder';
import { readTableCells, type TableCell } from './table-cells';

/** What the text of a cell that is a document of its own starts with. */
export interface CellStart {
  /** What conditions in it see. */
  readonly attributes: DocumentAttributes;
  /** What the text around the table sees. */
  readonly shownAround: DocumentAttributes;
  /** What the render carries out before the text of the cell, where a first reading has found it. */
  readonly ahead: ValuesAhead | null;
}

/**
 * Reads the text of a cell as a document.
 *
 * @param lines - All of it.
 * @param start - What it starts with.
 * @returns What its text sees at the end.
 */
export type CellDocumentReader = (lines: readonly SourceLine[], start: CellStart) => Generator<void, DocumentAttributes>;

/** All that a second reading of a cell has to go back to. */
interface BeforeCell {
  readonly point: Checkpoint;
  readonly attributes: DocumentAttributes;
  readonly shown: DocumentAttributes;
  readonly spent: Spent;
}

/** Finds the attribute lists that can give a block an empty id. */
const EMPTY_ID = /^\[.*\bid\s*=/;

const areIn = (lines: readonly SourceLine[], start: string): boolean => lines.some(({ text }) => text.includes(start));

/** How often the text of a cell is carried out: each copy that is shown counts, and the first one can set something for the others. */
function timesCarriedOut({ lines, shown }: TableCell): number {
  if (areIn(lines, '{counter')) return shown;
  return Math.min(shown, areIn(lines, '{set:') ? 2 : 1);
}

/** Whether each copy of a cell can say something else than the one before. */
const countsOn = (lines: readonly SourceLine[]): boolean => areIn(lines, '{counter') || lines[0]?.text.startsWith('include::') === true;

/** Whether the anchor at the start of a cell can be reached. That of a title in a row the render drops can not. */
const hasReachableStart = ({ content, shown, isTitle }: TableCell): boolean => content === 'text' && (shown > 0 || !isTitle);

/** Reads the cells of tables. */
export class TableReader {
  /**
   * Gets ready for the tables of one document.
   *
   * @param context - Its attributes, where to note what is found, and how includes are resolved.
   * @param text - Notes its text.
   * @param nesting - How deep the table stands that is read.
   * @param readDocument - Reads an AsciiDoc cell.
   */
  constructor(
    private readonly context: PreprocessorContext & DocumentContext,
    private readonly text: BlockText,
    private readonly nesting: Nesting,
    private readonly readDocument: CellDocumentReader,
  ) {}

  /** Told where included files start, if anybody wants to know. */
  private get starts(): FileStarts | undefined {
    return this.context.recorder.starts;
  }

  /**
   * Reads a table.
   *
   * @param lines - Those between its fences.
   * @param fence - The fence that closes it.
   * @param attributes - What the lists above it set.
   */
  *read(lines: readonly SourceLine[], fence: string, attributes: ListedAttributes): Generator<void, void> {
    const { isNested, pace, spent } = this.context;
    this.text.mark(lines, 'table');
    // The anchors in the row of titles come behind those of all other rows.
    const titles: Array<SourceLine | undefined> = [];
    for (const cell of yield* readTableCells(lines, { attributes, fence, isNested, spent }, pace)) {
      pace.count();
      if (pace.isDue()) yield;
      yield* this.readOneCell(cell, titles);
    }
    for (const start of titles) this.text.noteLeadingAnchor(start);
  }

  private *readOneCell(cell: TableCell, titles: Array<SourceLine | undefined>): Generator<void, void> {
    const { recorder } = this.context;
    const point = recorder.checkpoint();
    if (cell.content === 'asciidoc') yield* this.readCopies(cell);
    else if (cell.content !== 'literal') yield* this.readPlainCell(cell);
    if (hasReachableStart(cell)) {
      const start = cell.lines.find((line) => !isBlank(line));
      if (cell.isTitle) titles.push(start);
      else this.text.noteLeadingAnchor(start);
    }
    if (cell.shown > 0) return;
    recorder.hideMarkupSince(point, true);
    recorder.hideAnchorsSince(point);
  }

  /** Reads the text of a cell. What one says that the render drops counts for no other. */
  private *readPlainCell(cell: TableCell): Generator<void, void> {
    const { lines } = cell;
    const { recorder, spent } = this.context;
    const around = this.text.shown;
    if (cell.shown === 0) this.text.shown = around.copy();
    const first = recorder.checkpoint();
    yield* this.text.addEarly(lines);
    // Each copy that is shown shows the same but for what counts and for what the first one has set.
    const times = timesCarriedOut(cell);
    for (let copy = 1; copy < times && spent.copiedLines <= MAX_COPIED_LINES; copy++) {
      spent.copiedLines += lines.length;
      const shownHere = this.text.shown.early.carryOut(lines);
      if (copy === 1) recorder.showDropped(first, shownHere);
      this.text.countLater(lines);
    }
    this.text.shown = around;
  }

  /**
   * Reads an AsciiDoc cell once, and again for each copy as far as one counts on from the other. The second is also read
   * where it finds other attributes than the first. What a copy that the render drops says in its text does not count.
   * Asciidoctor.js shows nothing of a cell in a description list, as it forgets to render it; such a cell is read like
   * any other, as Asciidoctor itself shows it.
   */
  private *readCopies(cell: TableCell): Generator<void, void> {
    const { lines, shown, dropped } = cell;
    const { recorder, spent } = this.context;
    const first = recorder.checkpoint();
    let copies = countsOn(lines) ? shown + dropped : 1;
    for (let copy = 0; copy < copies; copy++) {
      if (copy > 0) {
        if (spent.copiedLines > MAX_COPIED_LINES) return;
        spent.copiedLines += lines.length;
        this.starts?.settle();
      }
      const point = recorder.checkpoint();
      // Copies that are all read the same way are read once here.
      const leavesOthers = yield* this.readCopy(lines, copy < shown, copies === 1 ? shown + dropped : 1);
      if (copies === 1 && shown > 1 && leavesOthers) copies = 2;
      if (copy === 1 && shown > 1) recorder.forgetCopy(point, first);
      else if (copy > 0) recorder.goBackTo(point);
    }
  }

  /**
   * Reads one copy of an AsciiDoc cell.
   *
   * @param lines - The text of the cell.
   * @param isShown - Whether the render shows this copy.
   * @param count - How many copies it stands for.
   * @returns Whether the next one finds other attributes.
   */
  private *readCopy(lines: readonly SourceLine[], isShown: boolean, count: number): Generator<void, boolean> {
    const { recorder } = this.context;
    const around = this.text.shown;
    const copiesAround = recorder.copies;
    if (!isShown) this.text.shown = around.copy();
    recorder.copies = copiesAround * count;
    const leavesOthers = yield* this.readCell(lines);
    recorder.copies = copiesAround;
    this.text.shown = around;
    return leavesOthers;
  }

  /** Reads an AsciiDoc cell, which is a document of its own (`Table.Cell`), and says whether the next one finds other attributes. */
  private *readCell(lines: readonly SourceLine[]): Generator<void, boolean> {
    if (!this.nesting.enter()) {
      this.text.mark(lines, 'too-deep');
      return false;
    }
    const { recorder, pace, attributes } = this.context;
    recorder.noteCell();
    pace.count(LINES_AS_CELL);
    const own = lines.length === 0 ? attributes : yield* this.readAsDocument(this.linesOf(lines));
    this.nesting.leave();
    recorder.noteId();
    return attributes.leaveCell(own);
  }

  /** Only the first line of a cell is asked for a directive again, as all lines were when the table was read. */
  private linesOf([first, ...others]: readonly SourceLine[]): readonly SourceLine[] {
    const start = first.text.includes('::') ? new Preprocessor([first], this.context) : new LineList([first]);
    const read: SourceLine[] = [];
    for (let line = start.next(); line !== undefined; line = start.next()) read.push(line);
    return [...read, ...others];
  }

  /**
   * Reads the text of a cell, and once more where it has titles that are replaced late: these come before its text as
   * well. What it counts was counted by then, so that the second time is for the values alone.
   *
   * @param lines - All of it.
   * @returns What conditions see at its end the first time.
   */
  private *readAsDocument(lines: readonly SourceLine[]): Generator<void, DocumentAttributes> {
    const { attributes, isNested } = this.context;
    const before = !isNested && lines.some(({ text }) => EMPTY_ID.test(text)) ? this.rememberAll() : null;
    const own = attributes.forCell();
    this.starts?.enter(own, own);
    const { ahead } = yield* this.readDocument(lines, { attributes: own, shownAround: this.text.shown, ahead: null });
    if (before !== null && ahead !== null) yield* this.readAgain(lines, before, ahead);
    this.starts?.enter(isNested ? attributes : null, this.text.shown);
    return own;
  }

  private rememberAll(): BeforeCell {
    const { recorder, attributes, spent } = this.context;
    return {
      point: recorder.checkpoint(),
      attributes: attributes.copy(),
      shown: this.text.shown.copy(),
      spent: { ...spent },
    };
  }

  private *readAgain(lines: readonly SourceLine[], before: BeforeCell, ahead: ValuesAhead): Generator<void, void> {
    this.context.recorder.goBackTo(before.point);
    this.starts?.readAgain(lines);
    Object.assign(this.context.spent, before.spent);
    const own = before.attributes.forCell();
    this.starts?.enter(own, own);
    yield* this.readDocument(lines, { attributes: own, shownAround: before.shown, ahead });
  }
}
